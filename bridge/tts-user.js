'use strict';
// Which user the computer voice's server (the Tontaube server in its own WSL distro) is started as.
// bridge/tts/setup.sh makes an unprivileged user, "tontaube", that owns the install; a distro set up by
// an older version of it has no such user and the server runs as root, as it always did. The bridge
// asks the distro once per start (the first time the voice server is started, never while speech is
// being made) and uses the user when the install is the one setup.sh now leaves, root otherwise.

const APP_USER = 'tontaube';
const USER_UV = '/usr/local/bin/uv';
const ROOT_UV = '/root/.local/bin/uv';
const APP_DIR = '/opt/tontaube';

// What the distro is asked, as one `sh -c` argument. It prints "cuff-code-tts-user: yes" only when
// everything setup.sh leaves is there: the user, the shared uv, the install owned by that user, and a
// Python environment that user can enter (one made by root points into /root).
const DETECT_MARK = 'cuff-code-tts-user:';
const DETECT_SCRIPT = [
  'id -u ' + APP_USER + ' >/dev/null 2>&1',
  '[ -x ' + USER_UV + ' ]',
  '[ "$(stat -c %U ' + APP_DIR + ' 2>/dev/null)" = ' + APP_USER + ' ]',
  '[ -f ' + APP_DIR + '/.venv/pyvenv.cfg ]',
  '! grep -q "^home = /root" ' + APP_DIR + '/.venv/pyvenv.cfg',
].join(' && ') + ' && echo "' + DETECT_MARK + ' yes" || echo "' + DETECT_MARK + ' no"';

/** true / false from the distro's answer, null when it did not answer (wsl failed, timed out). */
function parseDetect(out) {
  const m = new RegExp(DETECT_MARK + '\\s+(yes|no)\\b').exec(String(out || ''));
  return m ? m[1] === 'yes' : null;
}

/** How to start the server given what the distro said: { user, uv, root }. */
function startAs(hasUser) {
  return hasUser === true ? { user: APP_USER, uv: USER_UV, root: false } : { user: 'root', uv: ROOT_UV, root: true };
}

/**
 * wsl.exe's arguments to run [run] (one bash command line) in [distro] as [as] says. The user has no
 * login shell (setup.sh: nologin), and `wsl -u <user>` goes through that shell, which refuses ("This
 * account is currently not available"). So wsl enters as root and runuser steps down to the user, in
 * its own home (the model cache is there), the way setup.sh itself runs things as that user.
 */
function wslArgs(distro, as, run) {
  const sh = ['bash', '-lc', run];
  return ['-d', distro, '-u', 'root', '--'].concat(as.root ? sh : ['runuser', '-u', as.user, '--', 'env', 'HOME=/home/' + as.user].concat(sh));
}

const SUGGESTION ='the voice server runs as root because this distro was set up by an older version: '
  + 're-run bridge/tts/setup.sh (install.ps1 -Tts) once to run it as an unprivileged user; the downloaded voice models are kept';

/**
 * A function that says how to start the server, asking the distro at most once per bridge start.
 * [detect]: () => Promise<string|null>, the distro's output for DETECT_SCRIPT (null when it could not be
 * asked). [log]: one line of text. An answer from the distro is kept; a failure to ask is not (the next
 * start asks again), and starts as root, as before, meanwhile. The suggestion to re-run setup is logged once.
 */
function createStartPicker({ detect, log }) {
  let answer = null; // { user, uv, root }
  let pending = null;
  let said = false;
  return function pick() {
    if (answer) return Promise.resolve(answer);
    if (!pending) {
      pending = (async () => {
        let out = null;
        try { out = await detect(); } catch { out = null; }
        const has = parseDetect(out);
        const how = startAs(has);
        if (has !== null) answer = how;
        if (how.root && has === false && !said) { said = true; log(SUGGESTION); }
        return how;
      })().finally(() => { pending = null; });
    }
    return pending;
  };
}

module.exports = { APP_USER, USER_UV, ROOT_UV, DETECT_SCRIPT, DETECT_MARK, SUGGESTION, parseDetect, startAs, wslArgs, createStartPicker };
