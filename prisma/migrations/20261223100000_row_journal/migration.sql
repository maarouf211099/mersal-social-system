-- سجل تغييرات الصفوف ← «تراجع كامل» عن أي عملية (كأنها ماتعملتش)

CREATE TABLE "RowChange" (
    "id" BIGSERIAL NOT NULL,
    "txid" BIGINT NOT NULL,
    "tbl" TEXT NOT NULL,
    "pkCol" TEXT NOT NULL,
    "pk" TEXT NOT NULL,
    "op" CHAR(1) NOT NULL,
    "old" JSONB,
    "new" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RowChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RowChange_txid_idx" ON "RowChange"("txid");
CREATE INDEX "RowChange_tbl_pk_id_idx" ON "RowChange"("tbl", "pk", "id");
CREATE INDEX "RowChange_at_idx" ON "RowChange"("at");

-- العمود من غير default الأول (عشان العمليات القديمة تفضل NULL = قبل السجل)، وبعدين الـdefault للجديد
ALTER TABLE "Operation" ADD COLUMN "txid" BIGINT;
ALTER TABLE "Operation" ALTER COLUMN "txid" SET DEFAULT txid_current();
CREATE INDEX "Operation_txid_idx" ON "Operation"("txid");

-- الحماية (لا حذف للتحويلات/المكالمات/الاستردادات/سجل التعديلات/المرفقات) بتعدّي بس جوه «تراجع كامل» (social.undo = 1 — بيتسجل في السجل op_undone)
-- سجل التدقيق AuditLog محمي دايمًا
CREATE OR REPLACE FUNCTION social_forbid_change() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME <> 'AuditLog' AND coalesce(current_setting('social.undo', true), '') = '1' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'السجل % محمي: لا يمكن التعديل أو الحذف', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION row_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE pkc text := TG_ARGV[0]; o jsonb; n jsonb;
BEGIN
  IF coalesce(current_setting('social.nojournal', true), '') = '1' THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND o = n THEN RETURN NULL; END IF;
  INSERT INTO "RowChange"("txid", "tbl", "pkCol", "pk", "op", "old", "new")
  VALUES (txid_current(), TG_TABLE_NAME, pkc, coalesce(n->>pkc, o->>pkc), left(TG_OP, 1), o, n);
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['CaseChange','Decision','DecisionLine','PaymentBatch','Entitlement','Transfer','ContactAttempt','Refund','Task',
                          'InKindItem','InKindEvent','CommitteeDecision','ServiceExclusion','Attachment'] LOOP
    EXECUTE format('CREATE TRIGGER "row_journal" AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION row_journal(%L)', t, 'id');
  END LOOP;
  EXECUTE 'CREATE TRIGGER "row_journal" AFTER INSERT OR UPDATE OR DELETE ON "Case" FOR EACH ROW EXECUTE FUNCTION row_journal(''code'')';
END $$;

-- التراجع: p_apply=false ← فحص بس (التعارضات + اللي هيتشال معاها) · true ← تنفيذ لو مفيش تعارض.
-- p_derived = أنواع عمليات صفوفها «مشتقة» (توليد الشهر): لو مربوطة بحاجة هتتشال ومحدش لمسها بعد كده بتتشال معاها.
CREATE OR REPLACE FUNCTION journal_undo(p_tx bigint, p_apply boolean, p_derived text[]) RETURNS jsonb
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  r record; l record; fk record; c record; t record;
  benign text[] := ARRAY['updatedAt', 'assigneeId', 'startedAt', 'dueAt'];
  conf jsonb := '[]'::jsonb;
  changed text[]; lcols text[]; cols text; added int; lvl int := 0; ins_tx bigint; ex boolean;
  nspc oid := (SELECT oid FROM pg_namespace WHERE nspname = current_schema());
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _undo_del (tbl text, pk text, pkcol text, depth int, PRIMARY KEY (tbl, pk)) ON COMMIT DROP;
  TRUNCATE _undo_del;
  CREATE TEMP TABLE IF NOT EXISTS _undo_user (txid bigint PRIMARY KEY) ON COMMIT DROP;
  TRUNCATE _undo_user;
  -- transactions فيها عملية من الموظفين (غير المشتقة) — هي بس اللي بتمنع التراجع
  INSERT INTO _undo_user SELECT DISTINCT o.txid FROM "Operation" o WHERE o.txid IS NOT NULL AND o.txid <> p_tx AND NOT (o.type = ANY(p_derived));

  FOR r IN SELECT * FROM "RowChange" WHERE txid = p_tx ORDER BY id DESC LOOP
    changed := '{}';
    IF r.op = 'U' THEN
      SELECT coalesce(array_agg(e.key), '{}') INTO changed FROM jsonb_each(r.new) e WHERE (r.old -> e.key) IS DISTINCT FROM e.value AND e.key <> 'updatedAt';
    END IF;
    FOR l IN SELECT x.* FROM "RowChange" x JOIN _undo_user u ON u.txid = x.txid WHERE x.tbl = r.tbl AND x.pk = r.pk AND x.id > r.id LOOP
      IF l.op = 'U' THEN
        SELECT coalesce(array_agg(e.key), '{}') INTO lcols FROM jsonb_each(l.new) e WHERE (l.old -> e.key) IS DISTINCT FROM e.value AND e.key <> 'updatedAt';
      ELSE lcols := ARRAY['*']; END IF;
      IF (r.op = 'I' AND NOT (lcols <@ benign)) OR (r.op = 'U' AND (lcols && changed OR '*' = ANY(lcols))) OR (r.op = 'D' AND l.op = 'I') THEN
        conf := conf || jsonb_build_object('tbl', r.tbl, 'txid', l.txid, 'at', l.at);
      END IF;
    END LOOP;
    IF r.op = 'D' THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE %I::text = $1)', r.tbl, r."pkCol") INTO ex USING r.pk;
      IF ex AND NOT EXISTS (SELECT 1 FROM "RowChange" y WHERE y.txid = p_tx AND y.tbl = r.tbl AND y.pk = r.pk AND y.op = 'I' AND y.id < r.id) THEN
        conf := conf || jsonb_build_object('tbl', r.tbl, 'txid', NULL, 'exists', true);
      END IF;
    END IF;
    IF r.op = 'I' THEN INSERT INTO _undo_del VALUES (r.tbl, r.pk, r."pkCol", -1) ON CONFLICT DO NOTHING; END IF;
  END LOOP;

  -- الصفوف المربوطة باللي هيتشال (مفاتيح أجنبية): المشتقة اللي محدش لمسها بتتشال معاه، وغير كده = تعارض
  -- (إلا اللي العملية نفسها ربطته — التراجع بيرجّع الربط زي ما كان)
  LOOP
    added := 0;
    FOR fk IN
      SELECT cc.relname AS child, ca.attname AS childcol, pc.relname AS parent,
        (SELECT a2.attname FROM pg_constraint k JOIN pg_attribute a2 ON a2.attrelid = k.conrelid AND a2.attnum = k.conkey[1]
          WHERE k.conrelid = con.conrelid AND k.contype = 'p' AND array_length(k.conkey, 1) = 1) AS childpk
      FROM pg_constraint con
      JOIN pg_class cc ON cc.oid = con.conrelid JOIN pg_class pc ON pc.oid = con.confrelid
      JOIN pg_attribute ca ON ca.attrelid = con.conrelid AND ca.attnum = con.conkey[1]
      WHERE con.contype = 'f' AND array_length(con.conkey, 1) = 1 AND cc.relnamespace = nspc
        AND cc.relname NOT IN ('Operation', 'RowChange', 'AuditLog')
        AND pc.relname IN (SELECT DISTINCT d.tbl FROM _undo_del d)
    LOOP
      CONTINUE WHEN fk.childpk IS NULL;
      FOR c IN EXECUTE format('SELECT ch.%I::text AS pk FROM %I ch WHERE ch.%I::text IN (SELECT d.pk FROM _undo_del d WHERE d.tbl = %L)
          AND NOT EXISTS (SELECT 1 FROM _undo_del d2 WHERE d2.tbl = %L AND d2.pk = ch.%I::text)
          AND NOT EXISTS (SELECT 1 FROM "RowChange" y WHERE y.txid = $1 AND y.tbl = %L AND y.pk = ch.%I::text AND y.op = ''U''
                          AND (y.old ->> %L) IS DISTINCT FROM (y.new ->> %L))',
          fk.childpk, fk.child, fk.childcol, fk.parent, fk.child, fk.childpk, fk.child, fk.childpk, fk.childcol, fk.childcol) USING p_tx
      LOOP
        ins_tx := NULL;
        SELECT x.txid INTO ins_tx FROM "RowChange" x WHERE x.tbl = fk.child AND x.pk = c.pk AND x.op = 'I' ORDER BY x.id DESC LIMIT 1;
        IF ins_tx IS NULL THEN conf := conf || jsonb_build_object('tbl', fk.child, 'txid', NULL, 'old', true); CONTINUE; END IF;
        IF EXISTS (SELECT 1 FROM _undo_user u WHERE u.txid = ins_tx) THEN conf := conf || jsonb_build_object('tbl', fk.child, 'txid', ins_tx); CONTINUE; END IF;
        SELECT x.txid, x.at INTO t FROM "RowChange" x JOIN _undo_user u ON u.txid = x.txid
          WHERE x.tbl = fk.child AND x.pk = c.pk AND x.op <> 'I'
            AND (x.op = 'D' OR EXISTS (SELECT 1 FROM jsonb_each(x.new) e WHERE (x.old -> e.key) IS DISTINCT FROM e.value AND e.key <> 'updatedAt' AND NOT (e.key = ANY(benign))))
          ORDER BY x.id LIMIT 1;
        IF FOUND THEN conf := conf || jsonb_build_object('tbl', fk.child, 'txid', t.txid, 'at', t.at); CONTINUE; END IF;
        INSERT INTO _undo_del VALUES (fk.child, c.pk, fk.childpk, lvl) ON CONFLICT DO NOTHING;
        added := added + 1;
      END LOOP;
    END LOOP;
    EXIT WHEN added = 0 OR lvl > 8;
    lvl := lvl + 1;
  END LOOP;

  IF jsonb_array_length(conf) > 0 OR NOT p_apply THEN
    RETURN jsonb_build_object('conflicts', conf,
      'cascade', coalesce((SELECT jsonb_object_agg(z.tbl, z.n) FROM (SELECT d.tbl, count(*) n FROM _undo_del d WHERE d.depth >= 0 GROUP BY d.tbl) z), '{}'::jsonb),
      'changes', coalesce((SELECT jsonb_object_agg(z.tbl, z.n) FROM (SELECT x.tbl, count(*) n FROM "RowChange" x WHERE x.txid = p_tx GROUP BY x.tbl) z), '{}'::jsonb),
      'applied', false);
  END IF;

  PERFORM set_config('social.nojournal', '1', true);
  PERFORM set_config('social.undo', '1', true);
  FOR c IN SELECT d.* FROM _undo_del d WHERE d.depth >= 0 ORDER BY d.depth DESC LOOP
    EXECUTE format('DELETE FROM %I WHERE %I::text = $1', c.tbl, c.pkcol) USING c.pk;
  END LOOP;
  FOR r IN SELECT * FROM "RowChange" WHERE txid = p_tx ORDER BY id DESC LOOP
    IF r.op = 'I' THEN
      EXECUTE format('DELETE FROM %I WHERE %I::text = $1', r.tbl, r."pkCol") USING r.pk;
    ELSIF r.op = 'D' THEN
      EXECUTE format('INSERT INTO %I SELECT * FROM jsonb_populate_record(NULL::%I, $1)', r.tbl, r.tbl) USING r.old;
    ELSE
      SELECT string_agg(format('%I', e.key), ', ') INTO cols FROM jsonb_each(r.new) e WHERE (r.old -> e.key) IS DISTINCT FROM e.value;
      IF cols IS NOT NULL THEN
        EXECUTE format('UPDATE %I SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::%I, $1)) WHERE %I::text = $2', r.tbl, cols, cols, r.tbl, r."pkCol")
          USING r.old, r.new ->> r."pkCol";
      END IF;
    END IF;
  END LOOP;
  PERFORM set_config('social.undo', '', true);
  PERFORM set_config('social.nojournal', '', true);
  RETURN jsonb_build_object('conflicts', '[]'::jsonb,
    'cascade', coalesce((SELECT jsonb_object_agg(z.tbl, z.n) FROM (SELECT d.tbl, count(*) n FROM _undo_del d WHERE d.depth >= 0 GROUP BY d.tbl) z), '{}'::jsonb),
    'changes', coalesce((SELECT jsonb_object_agg(z.tbl, z.n) FROM (SELECT x.tbl, count(*) n FROM "RowChange" x WHERE x.txid = p_tx GROUP BY x.tbl) z), '{}'::jsonb),
    'applied', true);
END $$;
