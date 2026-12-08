-- Reserve Fund spreadsheet import
--
-- Two nullable JSONB columns on reserve_fund_plans:
--   importedData  the parsed spreadsheet (dynamic: years, detected categories, income/expense,
--                 yearly totals) — the imported view rendered alongside the manual items
--   aiAnalysis    the AI's analysis of that imported data (annual increases, trends, categories)
--
-- Additive and nullable: no existing plan, item, column or value changes, and every existing
-- query keeps working. No RLS change — inherited from the reserve_fund_plans table policy.
ALTER TABLE "reserve_fund_plans" ADD COLUMN IF NOT EXISTS "importedData" JSONB;
ALTER TABLE "reserve_fund_plans" ADD COLUMN IF NOT EXISTS "aiAnalysis" JSONB;
