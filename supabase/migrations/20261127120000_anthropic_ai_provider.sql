-- Tenants can store Anthropic (Claude) as their AI vendor.
alter table public.platform_settings drop constraint if exists platform_settings_provider_check;

alter table public.platform_settings
  add constraint platform_settings_provider_check
  check (provider in ('xai', 'openai', 'anthropic'));
