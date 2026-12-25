-- 0001_enable_rls.sql
-- 所有业务表启用 RLS 且不添加策略：anon/authenticated 角色无任何访问权限，
-- 应用仅通过服务端 postgres 角色（DATABASE_URL 直连）读写。
-- 阶段 4 如需客户端直连 Supabase，再为各表补充策略。

ALTER TABLE "public"."assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."point_logs_mirror" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."review_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."work_shares" ENABLE ROW LEVEL SECURITY;
