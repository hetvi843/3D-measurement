-- AlterEnum
ALTER TYPE "ReportStatus" ADD VALUE 'ARCHIVED';

-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "assessmentType" TEXT,
ADD COLUMN     "findings" TEXT,
ADD COLUMN     "overallCondition" INTEGER,
ADD COLUMN     "recommendations" TEXT;
