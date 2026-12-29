'use strict';
let sequence = 0;

const INSERT_ONE = 'INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.id VALUES';
const INSERT_MANY = 'INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.user_id SELECT';
const DELETE_REF = 'DELETE FROM dbo.notifications OUTPUT DELETED.user_id WHERE';
const DELETE_REPLY = "DELETE FROM dbo.notifications OUTPUT DELETED.user_id WHERE type = @type AND ref_id = @ref AND TRY_CAST(JSON_VALUE(data, '$.replyId') AS INT) = @reply;";
const COMPLETED_APPLY = "CROSS APPLY (SELECT COUNT(*) AS completed FROM dbo.orders o WHERE o.user_id = u.id AND o.status = 'completed') c";
const segmentOfCount = n => (n >= 8 ? 'loyal' : n >= 3 ? 'occasional' : 'walkin');
const completedOf = (state, userId) => (state.orders || []).filter(o => o.user_id === userId && o.status === 'completed').length;

const named = (params, prefix) => Object.keys(params).filter(key => new RegExp('^' + prefix + '\\d+$').test(key)).map(key => params[key]);

function handle(q, p, state) {
  if (q.startsWith(INSERT_ONE)) {
    const row = { id: String(++sequence), user_id: p.uid, type: p.type, ref_id: String(p.ref), data: JSON.parse(p.data) };
    state.rows.push(row);
    return { recordset: [{ id: row.id }], rowsAffected: [1] };
  }
  if (q.startsWith(INSERT_MANY)) {
    const segmented = q.includes(COMPLETED_APPLY) && q.endsWith(' = @segment;');
    const single = segmented || q.endsWith('FROM dbo.users u WHERE u.role = @role;');
    const roles = single ? [p.role] : named(p, 'role');
    const targets = (state.users || []).filter(user => roles.includes(user.role) && (single || !user.blacklisted)
      && (!segmented || segmentOfCount(completedOf(state, user.id)) === p.segment));
    for (const user of targets) {
      state.rows.push({ id: String(++sequence), user_id: user.id, type: p.type, ref_id: String(p.ref), data: JSON.parse(p.data) });
    }
    return { recordset: targets.map(user => ({ user_id: user.id })), rowsAffected: [targets.length] };
  }
  if (q === DELETE_REPLY) {
    const gone = state.rows.filter(row => row.type === p.type && row.ref_id === String(p.ref) && row.data.replyId === p.reply);
    for (const row of gone) state.rows.splice(state.rows.indexOf(row), 1);
    return { recordset: gone.map(row => ({ user_id: row.user_id })), rowsAffected: [gone.length] };
  }
  if (q.startsWith(DELETE_REF)) {
    const types = named(p, 'type');
    const gone = [];
    for (let index = state.rows.length - 1; index >= 0; index--) {
      const row = state.rows[index];
      if (types.includes(row.type) && row.ref_id === String(p.ref)) gone.unshift(state.rows.splice(index, 1)[0]);
    }
    return { recordset: gone.map(row => ({ user_id: row.user_id })), rowsAffected: [gone.length] };
  }
  return null;
}

const summarize = rows => rows.map(row => ({ userId: row.user_id, type: row.type, refId: row.ref_id, data: row.data }));

module.exports = { handle, summarize };
