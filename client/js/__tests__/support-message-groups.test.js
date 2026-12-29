const { check, eq } = require('./helpers/assert');
const { wait } = require('./helpers/sandbox');
const { setup, response, text } = require('./helpers/support-harness');

console.log('Support chat — waiting notice visibility and five-minute message groups');
const message = (id, kind, createdAt, senderUserId) => ({ id, kind, text: 'Message ' + id,
    createdAt: '2026-10-21T' + createdAt + 'Z', senderName: kind === 'admin' ? 'Staff' : 'Customer',
    ...(senderUserId ? { senderUserId } : {}) });
const messages = [
    message('1', 'customer', '08:00:00.000'),
    { ...message('2', 'system', '08:00:00.000'), text: 'quý khách vui lòng đợi ít phút' },
    message('3', 'customer', '08:00:30.000'),
    message('4', 'customer', '08:05:30.000'), // Exactly five minutes: same group.
    message('5', 'customer', '08:10:30.001'), // Five minutes plus one millisecond: new group.
    message('6', 'admin', '08:10:31.000', '10'),
    message('7', 'admin', '08:10:32.000', '20'), // Same display name, different Admin.
    message('8', 'admin', '08:11:00.000', '20')
];
const continued = row => row.className.split(' ').includes('is-continuation');

(async () => {
    const admin = setup('admin'); admin.login({ uid: 'staff' }, 'admin');
    admin.state.handle = c => {
        if (c.url.startsWith('/api/admin/support/conversations?')) return response({
            conversations: [{ id: '10', name: 'Customer', kind: 'customer' }], page: 1, totalPages: 1 });
        if (c.url.endsWith('/messages')) return response({ messages: messages.slice(2), nextBefore: '3' });
        if (c.url.endsWith('/messages?before=3')) return response({ messages: messages.slice(0, 3), nextBefore: null });
        if (c.url.endsWith('/read')) return response({ conversationId: '10', readMessageId: c.body.messageId });
    };
    await admin.win.BreezeAdminSupport.load(1);
    admin.get('admin-support-list').children[0].click(); await wait();
    admin.get('admin-support-older').click(); await wait();
    let rows = admin.get('admin-support-messages').children;
    eq('Admin retains every bubble, including the waiting notice, across history pages', rows.map(row => row.children[0].textContent),
        ['Message 1', 'quý khách vui lòng đợi ít phút', 'Message 3', 'Message 4', 'Message 5', 'Message 6', 'Message 7', 'Message 8']);
    check('waiting notice is shown in Admin transcript', text(admin.get('admin-support-messages')).includes(messages[1].text));
    eq('visible waiting notice separates Admin groups like the customer widget, across the page boundary', rows.map(continued),
        [false, false, false, true, false, false, false, true]);
    eq('only the last bubble of each group has a sender/time caption', rows.map(row => row.children.length), [2, 2, 1, 2, 2, 2, 1, 2]);
    check('last group caption includes sender and time', rows[7].children[1].textContent.includes('Staff · '));

    const user = setup('widget'); user.login(null);
    user.state.handle = c => {
        if (c.url === '/api/support/conversation') return response({ conversation: { id: '10' } });
        if (c.url === '/api/support/conversation/messages') return response({ conversation: { id: '10' }, messages, nextBefore: null });
    };
    user.byClass('breeze-support-launcher').click(); await wait();
    rows = user.byClass('breeze-support-transcript').children;
    eq('User still sees every message including waiting notice', rows.length, messages.length);
    check('waiting notice is retained for User', text(rows[1]).includes(messages[1].text));
    eq('visible notice and sender changes separate User groups', rows.map(continued),
        [false, false, false, true, false, false, false, true]);
    eq('User sees one caption at the end of each group', rows.map(row => row.children.find(el => el.className === 'breeze-support-message-content').children.length), [2, 2, 1, 2, 2, 2, 1, 2]);
    user.doc.fire('langchange');
    eq('language redraw keeps grouping and waiting notice', user.byClass('breeze-support-transcript').children.map(continued),
        [false, false, false, true, false, false, false, true]);

    const NEW_WAIT = 'quý khách chờ giây lát, chúng tôi sẽ trả lời ngay';
    const all = el => [el, ...el.children.flatMap(all)];
    const caption = row => row.children.find(el => el.className === 'breeze-support-message-content').children.find(el => el.className === 'breeze-support-sender');
    const botShape = row => [row.className.split(' ').includes('breeze-support-chat-message--bot'), row.className.includes('--system'),
        row.children.map(el => el.className), row.children[0].textContent, row.children[0].getAttribute('aria-hidden')];
    const BOT = [true, false, ['breeze-support-avatar breeze-support-avatar-small', 'breeze-support-message-content'], 'B', 'true'];
    const chat = [
        { id: '11', kind: 'customer', text: 'hello', createdAt: '2026-12-15T13:23:20.959Z', senderName: 'Customer' },
        { id: '12', kind: 'system', text: NEW_WAIT, createdAt: '2026-12-15T13:23:20.968Z', senderName: null },
        { id: '13', kind: 'admin', text: 'tôi có thể giúp gì', createdAt: '2026-12-15T13:24:05.273Z', senderName: 'BREEZE' }
    ];
    const bot = setup('widget'); bot.login(null);
    bot.state.handle = c => {
        if (c.url === '/api/support/conversation') return response({ conversation: { id: '20' } });
        if (c.url === '/api/support/conversation/messages') return response({ conversation: { id: '20' }, messages: chat, nextBefore: null });
    };
    bot.byClass('breeze-support-launcher').click(); await wait();
    let botRows = bot.byClass('breeze-support-transcript').children;
    eq('wait notice sits right below "hello" and before the admin reply',
        botRows.map(row => row.children.find(el => el.className === 'breeze-support-message-content').children[0].textContent), ['hello', NEW_WAIT, 'tôi có thể giúp gì']);
    eq('wait notice renders like the greeting: small B avatar left of the bubble, bot modifier', botShape(botRows[1]), BOT);
    eq('wait bubble uses the greeting bubble class', botRows[1].children[1].children[0].className, 'breeze-support-greeting');
    eq('wait caption is BREEZE with time', caption(botRows[1]).textContent, 'BREEZE · ' + new Date(chat[1].createdAt).toLocaleString('vi-VN'));
    check('no "Hệ thống" label is shown to the customer', !text(bot.byClass('breeze-support-transcript')).includes('Hệ thống'));
    eq('customer and admin rows keep their look without avatar', [botRows[0], botRows[2]].map(row => [row.className, row.children.length]),
        [['breeze-support-chat-message breeze-support-chat-message--customer', 1], ['breeze-support-chat-message breeze-support-chat-message--admin', 1]]);
    eq('customer caption stays Bạn', caption(botRows[0]).textContent, 'Bạn · ' + new Date(chat[0].createdAt).toLocaleString('vi-VN'));
    eq('staff caption is Nhân viên with time', caption(botRows[2]).textContent, 'Nhân viên · ' + new Date(chat[2].createdAt).toLocaleString('vi-VN'));
    bot.win.__i18n.current = 'en'; bot.doc.fire('langchange');
    botRows = bot.byClass('breeze-support-transcript').children;
    check('English redraw keeps BREEZE caption, never "System"', caption(botRows[1]).textContent.startsWith('BREEZE · ') &&
        !text(bot.byClass('breeze-support-transcript')).includes('System'));
    eq('English redraw translates staff and customer captions', [botRows[2], botRows[0]].map(row => caption(row).textContent.split(' · ')[0]), ['Staff', 'You']);
    eq('chat title and greeting sender stay BREEZE in English', [bot.byClass('breeze-support-brand').textContent, caption(bot.byClass('breeze-support-chat-message')).textContent], ['BREEZE', 'BREEZE']);
    eq('English redraw keeps the bot shape', botShape(botRows[1]), BOT);
    const oldRow = user.byClass('breeze-support-transcript').children[1];
    eq('old approved wording renders as the same bot message', botShape(oldRow), BOT);
    check('old wording keeps BREEZE caption', caption(oldRow).textContent.startsWith('BREEZE · ') && !text(oldRow).includes('Hệ thống'));

    const html = setup('widget'); html.login(null);
    const markup = '<img src=x onerror=alert(1)><b>đậm</b>';
    html.state.handle = c => {
        if (c.url === '/api/support/conversation') return response({ conversation: { id: '21' } });
        if (c.url === '/api/support/conversation/messages') return response({ conversation: { id: '21' }, nextBefore: null,
            messages: [chat[0], { ...chat[1], text: markup }] });
    };
    html.byClass('breeze-support-launcher').click(); await wait();
    const htmlRow = html.byClass('breeze-support-transcript').children[1];
    eq('HTML in a bot message is shown literally', htmlRow.children[1].children[0].textContent, markup);
    check('HTML in a bot message creates no element', htmlRow.children[1].children[0].children.length === 0 &&
        !all(html.byClass('breeze-support-transcript')).some(el => ['IMG', 'B'].includes(el.tagName)));

    function inbox(cid, feed, read) {
        const box = setup('admin'); box.login({ uid: 'staff' }, 'admin');
        box.state.handle = c => {
            if (c.url.startsWith('/api/admin/support/conversations?')) return response({
                conversations: [{ id: cid, name: 'Customer', kind: 'customer', unread: true, preview: 'hello' }], page: 1, totalPages: 1 });
            if (c.url.endsWith('/messages')) return response({ messages: feed, nextBefore: null });
            if (c.url.endsWith('/read')) return read ? read(c) : response({ conversationId: cid, readMessageId: c.body.messageId });
        };
        box.reads = () => box.calls.filter(c => c.url.endsWith('/read'));
        box.rows = () => box.get('admin-support-messages').children;
        box.open = async () => { await box.win.BreezeAdminSupport.load(1); box.get('admin-support-list').children[0].click(); await wait(); };
        return box;
    }
    const staff = inbox('20', chat);
    await staff.open();
    eq('Admin shows the wait notice between the customer message and the admin reply',
        staff.rows().map(row => [row.className, row.children[0].textContent]),
        [['adm-support-message adm-support-message--customer', 'hello'], ['adm-support-message adm-support-message--bot', NEW_WAIT],
            ['adm-support-message adm-support-message--admin', 'tôi có thể giúp gì']]);
    eq('Admin bot caption in Vietnamese', staff.rows()[1].children[1].textContent,
        'BREEZE · Tin tự động · ' + new Date(chat[1].createdAt).toLocaleString('vi-VN'));
    eq('Admin reply caption keeps its format', staff.rows()[2].children[1].textContent,
        'BREEZE · ' + new Date(chat[2].createdAt).toLocaleString('vi-VN'));
    eq('read acknowledgement still targets the latest customer message', staff.reads().map(c => c.body.messageId), ['11']);
    staff.win.__i18n.current = 'en'; staff.doc.fire('langchange'); await wait();
    eq('Admin bot caption in English', staff.rows()[1].children[1].textContent,
        'BREEZE · Automatic message · ' + new Date(chat[1].createdAt).toLocaleString('en-GB'));
    check('Admin never shows the removed System label', !text(staff.get('admin-support-messages')).includes('System') &&
        !text(staff.get('admin-support-messages')).includes('Hệ thống'));
    staff.win.__i18n.current = 'vi';

    let releaseRead;
    const tail = inbox('30', [{ ...chat[0], id: '31' }, { ...chat[1], id: '32' }],
        () => new Promise(resolve => { releaseRead = resolve; }));
    await tail.open();
    eq('wait notice as the last message: read POST still sends the latest customer id', tail.reads().map(c => c.body.messageId), ['31']);
    eq('wait notice as the last message renders on the admin side', tail.rows().map(row => row.className),
        ['adm-support-message adm-support-message--customer', 'adm-support-message adm-support-message--bot']);
    const unreadRows = () => tail.get('admin-support-list').children.filter(row => row.className.includes('is-unread')).length;
    eq('wait notice does not change the unread inbox state before server confirmation', unreadRows(), 1);
    const historyLoads = () => tail.calls.filter(c => c.url.endsWith('/messages')).length, loadsBefore = historyLoads();
    tail.get('admin-support-thread-refresh').click(); await wait();
    eq('refreshing a thread with a wait notice reloads history but sends no extra read acknowledgement',
        [historyLoads() > loadsBefore, tail.reads().length], [true, 1]);
    releaseRead(response({ conversationId: '30', readMessageId: '31' })); await wait();
    eq('confirmed read id is the customer message, not the wait notice', tail.reads().map(c => c.body.messageId), ['31']);

    const htmlAdmin = inbox('40', [chat[0], { ...chat[1], text: markup }]);
    await htmlAdmin.open();
    eq('HTML in an Admin bot message is shown literally', htmlAdmin.rows()[1].children[0].textContent, markup);
    check('HTML in an Admin bot message creates no element', htmlAdmin.rows()[1].children[0].children.length === 0 &&
        !all(htmlAdmin.get('admin-support-messages')).some(el => ['IMG', 'B'].includes(el.tagName)));

    const sameGroup = user.win.BreezeSupportAPI.sameGroup;
    check('missing dates never merge', !sameGroup({ kind: 'customer' }, { kind: 'customer' }));
    check('invalid dates never merge', !sameGroup({ ...messages[0], createdAt: 'bad' }, messages[2]));
    check('reversed dates never merge', !sameGroup(messages[3], messages[2]));
})();
