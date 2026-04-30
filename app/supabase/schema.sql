create table if not exists public.indubindu_app_state (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.indubindu_shopify_credentials (
  id bigserial primary key,
  shop_domain text not null,
  client_id text,
  client_secret text,
  admin_access_token text not null,
  webhook_secret text,
  api_version text not null default '2026-01',
  token_created_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists indubindu_shopify_credentials_active_idx
  on public.indubindu_shopify_credentials (is_active, updated_at desc);

alter table public.indubindu_app_state disable row level security;
alter table public.indubindu_shopify_credentials disable row level security;

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.indubindu_customers (
  id text primary key,
  name text not null default '',
  email text,
  phone text,
  phone_digits text,
  total_orders integer not null default 0,
  delivered_orders integer not null default 0,
  cancelled_orders integer not null default 0,
  rto_orders integer not null default 0,
  total_spent numeric not null default 0,
  last_order_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.indubindu_orders (
  id text primary key,
  shopify_order_id text,
  order_number text not null,
  customer_id text references public.indubindu_customers(id) on delete set null,
  customer_name text not null default '',
  customer_email text,
  customer_phone text,
  customer_phone_digits text,
  status text not null default 'pendingConfirmation',
  fulfillment_status text,
  payment_type text,
  financial_status text,
  order_value numeric not null default 0,
  total_items integer not null default 0,
  order_notes text,
  address text,
  pincode text,
  shipping_method text,
  awb_number text,
  created_at timestamptz not null,
  updated_at timestamptz not null default now(),
  due_date date,
  raw jsonb not null default '{}'::jsonb
);

create table if not exists public.indubindu_order_items (
  id text primary key,
  order_id text not null references public.indubindu_orders(id) on delete cascade,
  order_number text not null,
  product_name text not null default '',
  product_code text,
  production_codes text[] not null default '{}'::text[],
  sku text,
  size text,
  quantity integer not null default 1,
  unit_price numeric not null default 0,
  line_price numeric not null default 0,
  image_url text,
  variant_id text,
  barcode text,
  workflow_status text not null default 'pendingConfirmation',
  inventory_status text,
  inventory_used boolean,
  inventory_quantity_used integer not null default 0,
  item_notes text,
  created_at timestamptz not null,
  due_date date,
  raw jsonb not null default '{}'::jsonb
);

create table if not exists public.indubindu_inventory_products (
  id text primary key,
  product_code text not null,
  title text not null default '',
  handle text,
  image_url text,
  online_store_url text,
  product_type text,
  vendor text,
  total_quantity integer not null default 0,
  is_sized boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.indubindu_inventory_variants (
  id text primary key,
  product_id text not null references public.indubindu_inventory_products(id) on delete cascade,
  product_code text not null,
  size text not null,
  quantity integer not null default 0,
  source text not null default 'manual',
  is_manual_quantity boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.indubindu_team_users (
  id integer primary key,
  name text not null,
  role text not null,
  phone text,
  email text,
  employee_id text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.indubindu_timeline_comments (
  id text primary key,
  order_id text not null references public.indubindu_orders(id) on delete cascade,
  author_id text,
  author_name text not null,
  author_role text,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists indubindu_customers_email_idx on public.indubindu_customers (email);
create index if not exists indubindu_customers_phone_digits_idx on public.indubindu_customers (phone_digits);
create index if not exists indubindu_customers_name_trgm_idx on public.indubindu_customers using gin (name extensions.gin_trgm_ops);
create index if not exists indubindu_orders_number_idx on public.indubindu_orders (order_number);
create index if not exists indubindu_orders_created_at_idx on public.indubindu_orders (created_at desc);
create index if not exists indubindu_orders_customer_idx on public.indubindu_orders (customer_id, created_at desc);
create index if not exists indubindu_orders_customer_email_idx on public.indubindu_orders (customer_email);
create index if not exists indubindu_orders_customer_phone_idx on public.indubindu_orders (customer_phone_digits);
create index if not exists indubindu_order_items_order_idx on public.indubindu_order_items (order_id);
create index if not exists indubindu_order_items_sku_idx on public.indubindu_order_items (sku);
create index if not exists indubindu_order_items_product_name_trgm_idx on public.indubindu_order_items using gin (product_name extensions.gin_trgm_ops);
create index if not exists indubindu_inventory_variants_product_code_idx on public.indubindu_inventory_variants (product_code, size);

alter table public.indubindu_customers disable row level security;
alter table public.indubindu_orders disable row level security;
alter table public.indubindu_order_items disable row level security;
alter table public.indubindu_inventory_products disable row level security;
alter table public.indubindu_inventory_variants disable row level security;
alter table public.indubindu_team_users disable row level security;
alter table public.indubindu_timeline_comments disable row level security;
