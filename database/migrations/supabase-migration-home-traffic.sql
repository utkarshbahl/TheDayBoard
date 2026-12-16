-- Run this once in Supabase SQL Editor after the traffic analytics migration.
-- Adds the Home, Laundry, Clubs, and Opinions paths to analytics.

alter table public.site_page_views
  drop constraint if exists site_page_views_page_path_check;
