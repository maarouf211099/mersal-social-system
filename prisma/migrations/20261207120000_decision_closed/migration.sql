-- حالة قرار جديدة: «غلق» (منفصلة عن «متوقفة»)
ALTER TYPE "DecisionStatus" ADD VALUE IF NOT EXISTS 'closed';
