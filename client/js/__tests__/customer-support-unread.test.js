const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { setup, response, defer } = require('./helpers/support-harness');

console.log('customer-support.js — unread badge and read receipts');

const I18N = load('i18n.js').win.__i18n;
const message = (id, kind) => ({ id, kind, text: kind + ' ' + id, createdAt: '2026-12-09T08:00:00Z', senderName: kind === 'admin' ? 'BREEZE' : 'Customer' });
const READ = '/api/support/read';

function scenario(options) {
    options = options || {};
    const r = setup('widget');
    const data = { read: options.read === undefined ? '1' : options.read, messages: options.messages || [message('2', 'customer'), message('3', 'admin')], readStatus: 200 };
    r.data = data;
    r.state.handle = c => {
        if (c.url === '/api/support/conversation') return response({ conversation: { id: '10' }, customerReadMessageId: data.read, unread: 1 });
        if (c.url === '/api/support/conversation/messages') return response({ conversation: { id: '10' }, messages: data.messages, nextBefore: null, historyRevision: '1', customerReadMessageId: data.read, unread: 1 });
        if (c.url === READ) {
            if (data.pending) return data.pending.promise;
            if (data.readStatus !== 200) return response({ code: 'SUPPORT_ERROR' }, data.readStatus);
            data.read = c.body.messageId;
            return response({ conversationId: '10', readMessageId: c.body.messageId, unread: 0 });
        }
    };
    r.posts = () => r.calls.filter(c => c.url === READ);
    r.open = async () => { r.byClass('breeze-support-launcher').click(); await wait(); };
    r.refresh = async () => { r.byClass('breeze-support-refresh').click(); await wait(); };
    r.badge = () => r.byClass('breeze-support-badge');
    r.launcher = () => r.byClass('breeze-support-launcher');
    r.speak = () => r.launcher().children.filter(el => el.className === 'breeze-support-sr-only')[0];
    r.notify = (support, notifications) => r.doc.fire('notifychange', { detail: { notifications: notifications || 0, support } });
    return r;
}

(async function () {
    I18N.current = 'vi';

    {
        const r = scenario();
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        check('no badge and normal weight at first', r.badge().hidden && !r.launcher().classList.contains('has-unread'));
        r.notify(3);
        check('support count makes the contact button bold and shows the badge', !r.badge().hidden && r.badge().textContent === '3' && r.launcher().classList.contains('has-unread'));
        check('badge is a child of the button and hidden from assistive tech', r.badge().parentNode === r.launcher() && r.badge().getAttribute('aria-hidden') === 'true');
        eq('spoken text names the number', r.speak().textContent, '3 tin nhắn chưa đọc');
        eq('the label stays the second child', r.launcher().children[1].textContent, 'Liên hệ');
        r.notify(120);
        eq('over 99 shows 99+', r.badge().textContent, '99+');
        eq('spoken text keeps the real number', r.speak().textContent, '120 tin nhắn chưa đọc');
        r.notify(0, 6);
        check('notification-only counts leave the button alone', r.badge().hidden && !r.launcher().classList.contains('has-unread') && r.speak().textContent === '');
        r.notify(3);
        r.win.__i18n.current = 'en';
        r.doc.fire('langchange');
        eq('spoken text follows the language', r.speak().textContent, '3 unread messages');
        eq('label follows the language', r.launcher().children[1].textContent, 'Contact');
        r.win.__i18n.current = 'vi';
        r.doc.fire('langchange');
        r.doc.fire('notifychange', { detail: { notifications: 1, support: 'many' } });
        check('a malformed event clears rather than invents a count', r.badge().hidden);
        r.doc.fire('notifychange', {});
        check('an empty event is harmless', r.badge().hidden);
        r.notify(2);
        r.login({ uid: 'customer-b' }, 'customer');
        await wait();
        check('another account starts without the previous count', r.badge().hidden && !r.launcher().classList.contains('has-unread'));
        r.notify(4);
        r.login(null);
        check('signing out removes the badge', r.badge().hidden && !r.launcher().classList.contains('has-unread'));
    }

    {
        const r = scenario();
        r.login(null);
        r.notify(5);
        check('guests never get a badge or bold text', r.badge().hidden && !r.launcher().classList.contains('has-unread') && r.speak().textContent === '');
        await r.open();
        eq('guests never send a read receipt', r.posts().length, 0);
    }

    {
        const r = scenario();
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        eq('nothing is sent before the chat is opened', r.posts().length, 0);
        await r.open();
        eq('opening with an unread admin message sends one receipt for the latest admin message', r.posts().map(c => c.body), [{ messageId: '3' }]);
        check('receipt carries the customer identity', r.posts()[0].options.headers.Authorization === 'Bearer customer-a' && r.posts()[0].options.method === 'POST');
        await r.refresh();
        await r.refresh();
        eq('reloading the same history does not repeat the receipt', r.posts().length, 1);
        r.data.messages = r.data.messages.concat([message('4', 'customer'), message('5', 'admin'), message('6', 'customer')]);
        await r.refresh();
        eq('a newer admin message sends a new receipt with its id', r.posts().map(c => c.body.messageId), ['3', '5']);
        const before = r.calls.length;
        r.byClass('breeze-support-close').click();
        await wait();
        r.doc.fire('visibilitychange');
        await wait();
        eq('closing the panel and returning to the tab send nothing', r.calls.length, before);
    }

    {
        const r = scenario({ read: '3' });
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await r.open();
        eq('already read history sends nothing', r.posts().length, 0);
    }

    {
        const r = scenario({ read: null, messages: [message('2', 'customer')] });
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await r.open();
        eq('history without admin messages sends nothing', r.posts().length, 0);
    }

    {
        const r = scenario({ read: '9', messages: [message('10', 'admin')] });
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await r.open();
        eq('ids compare as numbers, not text: 10 is newer than 9', r.posts().map(c => c.body.messageId), ['10']);
        const older = scenario({ read: '10', messages: [message('9', 'admin')] });
        older.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await older.open();
        eq('and 9 is not newer than 10', older.posts().length, 0);
        const huge = scenario({ read: '999999999999999999', messages: [message('1000000000000000000', 'admin')] });
        huge.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await huge.open();
        eq('ids beyond 2^53 still compare exactly', huge.posts().map(c => c.body.messageId), ['1000000000000000000']);
    }

    {
        const r = scenario();
        r.doc.hidden = true;
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await r.open();
        eq('a hidden tab sends nothing even with the panel open', r.posts().length, 0);
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        await wait();
        eq('showing the tab sends the receipt', r.posts().map(c => c.body.messageId), ['3']);
        r.doc.fire('visibilitychange');
        await wait();
        eq('showing it again does not repeat', r.posts().length, 1);
    }

    {
        const r = scenario();
        r.data.readStatus = 500;
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await r.open();
        await wait(60);
        eq('a failed receipt is not retried in a loop', r.posts().length, 1);
        check('a failed receipt leaves the chat usable', !r.get('breeze-support-panel').hidden);
        r.data.readStatus = 200;
        await r.refresh();
        eq('the next refresh tries again', r.posts().length, 2);
    }

    {
        const r = scenario();
        r.data.pending = defer();
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        await r.open();
        await r.refresh();
        eq('only one receipt is in flight at a time', r.posts().length, 1);
        r.data.messages = r.data.messages.concat([message('5', 'admin')]);
        await r.refresh();
        eq('a message arriving meanwhile waits for the first receipt', r.posts().length, 1);
        r.data.read = '3';
        const done = r.data.pending;
        r.data.pending = null;
        done.resolve(response({ conversationId: '10', readMessageId: '3', unread: 1 }));
        await wait();
        eq('then its receipt follows', r.posts().map(c => c.body.messageId), ['3', '5']);
    }

    {
        const r = scenario();
        r.login({ uid: 'customer-a' }, 'customer');
        await wait();
        const api = r.win.BreezeCustomerSupport;
        check('widget exposes a way to open the chat', typeof api.open === 'function');
        check('opening works from outside', api.open() === true && !r.get('breeze-support-panel').hidden && r.launcher().hidden);
        await wait();
        eq('opened from outside loads the conversation and acknowledges', r.posts().length, 1);
        check('opening again is a no-op', api.open() === false);
        const hidden = scenario();
        hidden.login({ uid: 'customer-a' }, 'customer');
        check('cannot open before the customer check finished', hidden.win.BreezeCustomerSupport.open() === false && hidden.get('breeze-support-panel').hidden);
        const admin = scenario();
        admin.login({ uid: 'admin-a' }, 'admin');
        await wait();
        check('admin never gets the chat from outside either', admin.win.BreezeCustomerSupport.open() === false && admin.get('breeze-support-panel').hidden);
    }

    {
        const source = fs.readFileSync(path.join(__dirname, '..', 'customer-support.js'), 'utf8');
        check('widget still avoids markup injection, its own transport and storage', !/innerHTML|EventSource|localStorage|sessionStorage|WebSocket|\.send\(/.test(source));
        const css = fs.readFileSync(path.join(__dirname, '..', '..', 'css', 'customer-support.css'), 'utf8');
        check('badge sits at the top-left corner of the button', /\.breeze-support-badge\s*\{[^}]*top:\s*-\d+px;[^}]*left:\s*-\d+px/.test(css));
        check('launcher is the badge anchor and unread text is bold', /\.breeze-support-launcher\s*\{\s*position:\s*relative/.test(css) && /has-unread\s*\{\s*font-weight:\s*700/.test(css));
        check('badge text uses theme tokens, not raw white or black', !/breeze-support-badge[^}]*#(?:fff|ffffff|000|000000)\b/i.test(css));
        const keys = Object.keys(I18N.UI.vi).filter(k => k === 'notif.supportBadgeAria');
        check('badge text has both languages', keys.length === 1 && !!I18N.UI.en['notif.supportBadgeAria']);
    }
})();
