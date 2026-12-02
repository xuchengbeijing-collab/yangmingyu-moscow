-- ============================================================
-- 增量升级脚本 v2（在已初始化的 yangmingyu_lottery_version 上执行）
-- 用于支持：菜品图片、招牌标签、加购推荐、单品辣度开关、分类改名、门店设置、公开奖池余量公示
-- ============================================================

-- 1. 菜单表新增菜品图片、招牌推荐、下单加购推荐、是否可选辣度字段
ALTER TABLE menu ADD COLUMN IF NOT EXISTS image_url text DEFAULT '';
ALTER TABLE menu ADD COLUMN IF NOT EXISTS is_hot boolean NOT NULL DEFAULT false;
ALTER TABLE menu ADD COLUMN IF NOT EXISTS is_addon boolean NOT NULL DEFAULT false;
ALTER TABLE menu ADD COLUMN IF NOT EXISTS has_spice boolean NOT NULL DEFAULT false;

-- 默认为所有黄焖系列菜品开启辣度选择，并将「黄焖系列」改名为「黄焖系列（现做）」
UPDATE menu
SET has_spice = true
WHERE category_zh ILIKE '%黄焖%' OR category ILIKE '%Тушёные%';

UPDATE menu
SET category_zh = '黄焖系列（现做）'
WHERE category_zh = '黄焖系列';

-- 2. 默认门店营业时间、社群与收款/图片设置
INSERT INTO settings (key, value) VALUES
  ('shop_hours', '10:30 - 22:00'),
  ('telegram_url', ''),
  ('mascot_url', ''),
  ('host_qr_url', ''),
  ('wechat_pay_qr_url', ''),
  ('alipay_qr_url', ''),
  ('alipay_url', ''),
  ('bank_phone', '+79111341696'),
  ('bank_transfer_info', 'Т-Банк / Сбербанк · +79111341696'),
  ('bank_qr_url', '')
ON CONFLICT (key) DO NOTHING;

UPDATE settings SET value = '10:30 - 22:00'
WHERE key = 'shop_hours' AND value = '10:30 - 22:30';

-- 2b. Supabase Storage 公开图片存储桶（用于菜品实拍图、收款码、吉祥物、店主微信二维码）
INSERT INTO storage.buckets (id, name, public)
VALUES ('shop-assets', 'shop-assets', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "shop_assets_public_read" ON storage.objects;
CREATE POLICY "shop_assets_public_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'shop-assets');

DROP POLICY IF EXISTS "shop_assets_public_insert" ON storage.objects;
CREATE POLICY "shop_assets_public_insert" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'shop-assets');

DROP POLICY IF EXISTS "shop_assets_public_update" ON storage.objects;
CREATE POLICY "shop_assets_public_update" ON storage.objects
  FOR UPDATE USING (bucket_id = 'shop-assets') WITH CHECK (bucket_id = 'shop-assets');

-- 3. 公开奖池余量汇总 RPC（仅返回各启用奖项的名称与剩余张数，不泄露券码）
CREATE OR REPLACE FUNCTION get_lottery_pool_summary()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  FROM (
    SELECT
      p.id,
      p.name_zh,
      p.name_ru,
      p.prize_type,
      p.prize_value,
      p.probability,
      (SELECT count(*) FROM coupons c WHERE c.prize_id = p.id AND c.status = 'pool')::int AS remaining_count
    FROM lottery_prizes p
    WHERE p.active = true AND p.probability > 0
    ORDER BY p.id ASC
  ) t;
$$;

GRANT EXECUTE ON FUNCTION get_lottery_pool_summary() TO anon, authenticated;
