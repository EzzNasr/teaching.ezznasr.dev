// Making an account, signing in, and staying signed in.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');

describe('signing in', () => {
  it('a student who registered can sign in with the same phone and password', () => {
    const be = start(), sara = be.student('Sara Mahmoud', { phone: '01000000002', password: 'right-password' });
    const r = be.signIn(sara).login;
    has(r, { ok: true });
    ok(r.session_token && r.session_token !== sara.creds.session_token, 'a new sign-in gets its own session');
  });

  it('the older device is signed out when the student signs in on another one', () => {
    const be = start(), oldPhone = be.student('Sara'), newPhone = be.signIn(oldPhone);
    has(be.send('check_session', {}, newPhone), { valid: true });
    has(be.send('check_session', {}, oldPhone), { valid: false });
  });

  it('an account without a saved session opens only after signing in', () => {
    const be = start(), sara = be.student('Sara');
    be.edit('Students', { display_name: 'Sara' }, { session_token: '' });
    [undefined, null, '', 'null', [], [''], {}, 0, false, true].forEach(session_token => {
      const who = { creds: { student_id: sara.creds.student_id, session_token } };
      const { result, saved } = be.savedDuring(() => be.send('get_my_results', {}, who));
      refused(result, null, 'session ' + JSON.stringify(session_token));
      eq(saved, false, 'something was saved');
    });
    has(be.signIn(sara).login, { ok: true });
  });

  it('a wrong password is refused and changes nothing', () => {
    const be = start(), sara = be.student('Sara');
    const { result, saved } = be.savedDuring(() => be.send('login_student', { phone: sara.phone, password_hash: be.password('wrong') }));
    refused(result);
    eq(saved, false, 'something was saved');
    ok(!result.session_token, 'no session is given out');
  });

  it('after ten wrong passwords even the right one has to wait half an hour', () => {
    const be = start(), sara = be.student('Sara');
    for (let i = 0; i < 10; i++) refused(be.send('login_student', { phone: sara.phone, password_hash: be.password('wrong ' + i) }));
    refused(be.signIn(sara).login);
    be.wait({ minutes: 31 });
    has(be.signIn(sara).login, { ok: true });
  });

  it('the leading 0 of a phone number survives being saved', () => {
    const be = start(); be.student('Sara', { phone: '01000000002', parent_phone: '01100000009' });
    const row = be.rows('Students').find(r => r.display_name === 'Sara');
    eq([row.phone, row.parent_phone], ['01000000002', '01100000009']);
  });
});
finish();
