-- 接口方法成为统一售价中心：分辨率档位、Token 阶梯价、动态倍率规则
ALTER TABLE "api_methods" ADD COLUMN IF NOT EXISTS "price_tiers" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "api_methods" ADD COLUMN IF NOT EXISTS "price_rules" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "api_methods" ADD COLUMN IF NOT EXISTS "dynamic_rules" jsonb DEFAULT '{}'::jsonb NOT NULL;
