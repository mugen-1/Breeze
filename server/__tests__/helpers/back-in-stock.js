'use strict';

const PRODUCT_SQL = 'SELECT p.id, p.slug, p.is_active, (SELECT slug FROM dbo.categories WHERE id = p.category_id) AS category_slug,';
const PRODUCT_TAIL = 'FROM dbo.products p WITH (UPDLOCK, HOLDLOCK) WHERE p.id = @pid;';
const VARIANT_SQL = 'SELECT v.id, v.product_id, v.size, v.color, v.is_base, v.is_active, v.stock, pc.is_active AS color_active, pc.label AS color_label FROM dbo.product_variants v';
const NOTIFY_SQL = 'INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.user_id SELECT w.user_id';

const result = rows => ({ recordset: rows, recordsets: [rows], rowsAffected: [rows.length] });

function createAvailability() {
  const fake = { source: {}, fail: null, calls: [], inserted: [] };
  fake.reset = (source = {}) => {
    fake.source = source;
    fake.fail = null;
    fake.calls = [];
    fake.inserted = [];
  };
  fake.flip = (productId, variantId, watchers = [501]) => {
    let reads = 0;
    fake.reset({
      product: pid => ({ id: pid, slug: 'p-' + pid, is_active: true, category_slug: 'khac', size_configured: 0, color_configured: 0 }),
      variants: pid => (pid === productId ? [{ id: variantId, product_id: pid, size: null, color: null, is_base: true,
        is_active: true, stock: reads++ === 0 ? 0 : 5, color_active: null, color_label: null }] : []),
      watchers: () => watchers,
    });
  };
  fake.handle = (q, p) => {
    if (q.startsWith(PRODUCT_SQL) && q.endsWith(PRODUCT_TAIL)) {
      fake.calls.push('product:' + p.pid);
      const row = fake.source.product ? fake.source.product(p.pid) : null;
      return result(row ? [row] : []);
    }
    if (q.startsWith(VARIANT_SQL)) {
      fake.calls.push('variants:' + p.pid);
      return result(fake.source.variants ? fake.source.variants(p.pid) : []);
    }
    if (q.startsWith(NOTIFY_SQL)) {
      fake.calls.push('notify:' + p.vid);
      if (fake.fail) throw fake.fail;
      const users = fake.source.watchers ? fake.source.watchers(p.vid) : [];
      fake.inserted.push({ variantId: p.vid, ref: p.ref, type: p.type, role: p.role, data: JSON.parse(p.data), users });
      return result(users.map(userId => ({ user_id: userId })));
    }
    return null;
  };
  return fake;
}

module.exports = { createAvailability, PRODUCT_SQL, VARIANT_SQL, NOTIFY_SQL };
