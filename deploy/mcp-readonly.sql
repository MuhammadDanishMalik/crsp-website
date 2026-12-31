-- The database user of the MCP server: it can read these columns and nothing else, and it can change nothing.
-- Safe to run again (do so when src/mcp/data-access.ts reads a new column). Run through deploy/mcp-setup.sh.
do $$ begin if not exists (select 1 from pg_roles where rolname = 'crsp_mcp_ro') then create role crsp_mcp_ro nologin; end if; end $$;
alter role crsp_mcp_ro set default_transaction_read_only = on;
alter role crsp_mcp_ro set statement_timeout = '10s';
revoke all on all tables in schema public from crsp_mcp_ro;
grant usage on schema public to crsp_mcp_ro;
grant select (id, business_id, name, code, city) on public.branches to crsp_mcp_ro;
grant select (id, business_id, role_id, full_name, is_active, hire_date, salary_type, salary_amount) on public.staff to crsp_mcp_ro;
grant select (id, name) on public.roles to crsp_mcp_ro;
grant select (staff_id, branch_id) on public.staff_branches to crsp_mcp_ro;
grant select (staff_id, branch_id, work_date, status, minutes_worked) on public.attendance to crsp_mcp_ro;
grant select (id, branch_id, order_no, business_date, type, status, table_no, customer_id, customer_name, delivery_zone_id, subtotal, discount_total, service_charge, delivery_charge, tax_total, total, amount_paid, created_by, voided_by, void_reason, created_at, completed_at) on public.orders to crsp_mcp_ro;
grant select (id, order_id, item_id, name_snapshot, size_name, unit_price, quantity, discount_amount, line_total, cost_snapshot, is_voided) on public.order_items to crsp_mcp_ro;
grant select (order_item_id, name_snapshot, price_delta, is_removal) on public.order_item_modifiers to crsp_mcp_ro;
grant select (order_id, branch_id, method, status, amount, created_at) on public.payments to crsp_mcp_ro;
grant select (order_id, branch_id, kind, method, amount, reason_code, requested_by, approved_by, created_at) on public.refunds to crsp_mcp_ro;
grant select (id, business_id, name, phone, loyalty_points, account_balance, is_corporate, created_at) on public.customers to crsp_mcp_ro;
grant select (id, business_id, name) on public.categories to crsp_mcp_ro;
grant select (id, business_id, category_id, name, description, base_price, is_combo, is_active) on public.menu_items to crsp_mcp_ro;
grant select (id, item_id, name, price_delta, is_default) on public.item_sizes to crsp_mcp_ro;
grant select (branch_id, item_id, price, is_available, sold_out_reason) on public.branch_menu_items to crsp_mcp_ro;
grant select (item_id, size_id, ingredient_id, quantity, unit_id) on public.recipes to crsp_mcp_ro;
grant select (id, business_id, name, base_unit_id, avg_cost, is_imported, is_active) on public.ingredients to crsp_mcp_ro;
grant select (id, code) on public.units to crsp_mcp_ro;
grant select (branch_id, ingredient_id, quantity, reorder_level) on public.ingredient_stock to crsp_mcp_ro;
grant select (id, branch_id, ingredient_id, type, quantity, unit_cost, reason_code_id, created_by, created_at) on public.stock_movements to crsp_mcp_ro;
grant select (id, label) on public.reason_codes to crsp_mcp_ro;
grant select (branch_id, ingredient_id, batch_no, expiry_date, quantity_remaining) on public.stock_batches to crsp_mcp_ro;
grant select (id, business_id, name, is_importer, balance, is_active) on public.suppliers to crsp_mcp_ro;
grant select (id, branch_id, supplier_id, po_no, status, expected_date, total, created_by, created_at) on public.purchase_orders to crsp_mcp_ro;
grant select (po_id, ingredient_id, quantity, received_qty, unit_cost) on public.purchase_order_lines to crsp_mcp_ro;
grant select (supplier_id, branch_id, amount, method, created_at) on public.supplier_payments to crsp_mcp_ro;
grant select (id, branch_id, category_id, expense_date, amount, payment_source, description, created_by) on public.expenses to crsp_mcp_ro;
grant select (id, name) on public.expense_categories to crsp_mcp_ro;
grant select (id, branch_id, staff_id, status, opened_at, closed_at, opening_float, expected_cash, counted_cash, over_short) on public.shifts to crsp_mcp_ro;
grant select (shift_id, branch_id, type, amount) on public.cash_movements to crsp_mcp_ro;
grant select (id, order_id, branch_id, rider_id, status, assigned_at, picked_at, delivered_at, cash_to_collect, cash_collected, failure_reason) on public.deliveries to crsp_mcp_ro;
grant select (id, name) on public.delivery_zones to crsp_mcp_ro;
grant select (id, business_id, branch_id, action, entity, actor_id, approver_id, created_at) on public.audit_logs to crsp_mcp_ro;

-- Row level security: where it is on (a database that came from Supabase), a user without a policy gets NO rows and no error.
-- This lets crsp_mcp_ro read the rows of the tables above; which columns stays as granted, and nothing changes for anybody else.
do $$ declare t record; begin
  for t in select distinct c.oid::regclass as name from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public' and c.relrowsecurity and a.attnum > 0 and not a.attisdropped and has_column_privilege('crsp_mcp_ro', c.oid, a.attnum, 'select')
  loop
    execute format('drop policy if exists crsp_mcp_read on %s', t.name);
    execute format('create policy crsp_mcp_read on %s for select to crsp_mcp_ro using (true)', t.name);
  end loop;
end $$;
