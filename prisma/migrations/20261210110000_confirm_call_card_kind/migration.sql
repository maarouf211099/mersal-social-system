-- اختيار وقت تسجيل القرار: الحالة تنزل «استكمال البيانات» لمكالمة تأكيد (والبيانات بتفضل زي ما هي)
ALTER TABLE "DecisionLine" ADD COLUMN "confirmCall" BOOLEAN NOT NULL DEFAULT false;

-- الكروت اللي اتسجلت من الاستيراد القديم كـ«مالي»: الأساسي فيها رقم الهاتف بس (مش اسم المستلم والرقم القومي)
UPDATE "Service" SET kind = 'card' WHERE kind <> 'card' AND btrim(name) LIKE 'كارت%';
