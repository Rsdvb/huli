// Only public host pins and the one-shot OpenSSH agent protocol cross the VM
// boundary. In particular, the VM never receives the connected network socket.
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { isIPv4 } from 'node:net'
import ssh2 from 'ssh2'

// Use a fresh agent with no inherited identities or agent socket. A closed
// input stream ends the script and the agent. The timeout also covers a lost
// host CLI. All paths are resolved inside the selected, single-account VM.
const signer = String.raw`
import base64, hashlib, os, pathlib, pwd, signal, socket, stat, subprocess, sys
signal.alarm(90)
def require(test):
    if not test:
        raise SystemExit(1)
def packet(conn, size):
    data = b''
    while len(data) < size:
        chunk = conn.recv(size-len(data))
        require(chunk)
        data += chunk
    return data
home = pathlib.Path(pwd.getpwuid(os.getuid()).pw_dir)
folder = home / '.ssh'
key = folder / sys.argv[1]
known = folder / 'known_hosts'
require(key.parent == folder and key.name == sys.argv[1])
require(folder.resolve(strict=True) == folder and not os.path.ismount(folder))
require(folder.stat().st_uid == os.getuid() and not folder.stat().st_mode & 0o022)
for path in (key,known):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1)
    require(info.st_dev == home.stat().st_dev and not info.st_mode & (0o077 if path == key else 0o022))
    require(info.st_size <= (65536 if path == key else 4194304))
# No working directory, shared filesystem, inherited ssh_config or shell here.
env = dict(PATH='/usr/bin:/bin', HOME=str(home), SSH_ASKPASS_REQUIRE='never', SSH_AUTH_SOCK=os.environ['SSH_AUTH_SOCK'])
def run(args):
    return subprocess.run(args, cwd='/', stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=6, check=True, env=env).stdout
rows = run(['/usr/bin/ssh-keygen','-F',sys.argv[2],'-f',str(known)])
pins = set()
for row in rows.splitlines():
    if not row or row.startswith(b'#'):
        continue
    fields = row.split()
    require(len(fields) >= 3 and not fields[0].startswith(b'@'))
    pins.add(hashlib.sha256(base64.b64decode(fields[2],validate=True)).hexdigest())
require(0 < len(pins) <= 32)
run(['/usr/bin/ssh-add','-q','-k','-t','90',str(key)])
with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as conn:
    conn.connect(env['SSH_AUTH_SOCK'])
    print('guest-pins ' + ' '.join(sorted(pins)),flush=True)
    for kind in (11,13):
        line = sys.stdin.buffer.readline(65536)
        require(line.endswith(b'\n'))
        data = base64.b64decode(line.strip(),validate=True)
        require(len(data) >= 5 and data[4] == kind and int.from_bytes(data[:4],'big') == len(data)-4)
        conn.sendall(data)
        header = packet(conn,4)
        size = int.from_bytes(header,'big')
        require(0 < size <= 32768)
        print(base64.b64encode(header+packet(conn,size)).decode('ascii'),flush=True)
    sys.stdin.buffer.read(1)
`

export function signerArgs({ host, port, key }) {
  if (
    !isIPv4(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}$/.test(key)
  )
    throw Error()
  return [
    'run',
    '--workdir',
    '/',
    '/usr/bin/env',
    '-i',
    'PATH=/usr/bin:/bin',
    '/usr/bin/ssh-agent',
    '-t',
    '90',
    '/usr/bin/python3',
    '-I',
    '-c',
    signer,
    key,
    port === 22 ? host : '[' + host + ']:' + port,
  ]
}

export function launchSigner({ cli, env, target, signal }) {
  return spawn(cli, signerArgs(target), {
    cwd: dirname(cli),
    windowsHide: true,
    shell: false,
    signal,
    env,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
}

const failure = (text) => ({ failed: true, text })
const interrupted = () => failure('SSH 直连已中止。命令可能已运行，请核对远程状态，不要重试。')

// Two exchanges with a single process. Do not let a malformed reply, an
// absent VM key, or a server offering another login method select a default.
class GuestAgent extends ssh2.BaseAgent {
  constructor(protocol) {
    super()
    this.protocol = protocol
    this.signed = false
  }
  getIdentities(cb) {
    this.protocol.getIdentities((error, keys) => {
      if (error || keys?.length !== 1) return cb(Error('No single guest key'))
      cb(null, keys)
    })
  }
  sign(key, data, options, cb) {
    if (this.signed) return cb(Error('Already signed'))
    this.protocol.sign(key, data, options, (error, signature) => {
      if (!error) this.signed = true
      cb(error, signature)
    })
  }
}

export async function guestCommand({
  target,
  command,
  signal,
  signerProcess,
  openLink,
  checkRoute,
}) {
  const session = new AbortController()
  const lifetime = AbortSignal.any([signal, session.signal])
  const protocol = new ssh2.AgentProtocol(true)
  const agent = new GuestAgent(protocol)
  const client = new ssh2.Client()
  return new Promise((resolve) => {
    let child,
      link,
      ended = false,
      buffer = '',
      stage = 0,
      started = false
    let reason =
      '虚拟机 SSH 身份不可用。请检查客机 .ssh 中的密钥、权限和 known_hosts，不会尝试宿主机密钥。'
    const timer = setTimeout(() => finish(started ? interrupted() : failure(reason)), 60000)
    function finish(result) {
      if (ended) return
      ended = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      child?.stdin.end()
      session.abort()
      protocol.destroy()
      client.destroy()
      link?.destroy()
      resolve(result)
    }
    const cancel = () => finish(interrupted())
    const fail = () => finish(started ? interrupted() : failure(reason))
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    protocol.on('error', fail)
    client.on('error', fail).once('close', fail)
    function execute() {
      if (ended) return
      if (!agent.signed) return fail()
      started = true
      client.exec(command, { pty: false, agentForward: false }, (error, stream) => {
        if (error) return fail()
        const chunks = []
        let total = 0
        stream.on('error', fail)
        stream.stderr.on('error', fail).resume()
        stream.on('data', (chunk) => {
          total += chunk.length
          if (total > 65536) return fail()
          chunks.push(chunk)
        })
        stream.on('close', (code) => {
          if (!Number.isInteger(code)) return fail()
          const output = Buffer.concat(chunks).toString('utf8')
          finish(
            code === 0
              ? { text: output || '命令成功，无标准输出。' }
              : failure('远程退出码 ' + code + '\n' + output),
          )
        })
        stream.end()
      })
    }
    client.once('ready', () => {
      void checkRoute().then(execute, fail)
    })
    async function connect(pins) {
      await checkRoute()
      if (ended) return
      reason = '未能建立已验证的直连，请核对网络、虚拟机密钥和客机已保存的主机指纹。'
      link = openLink(lifetime)
      if (!link) throw Error()
      link.on('error', fail)
      client.connect({
        sock: link,
        username: target.user,
        agent,
        authHandler: ['agent'],
        agentForward: false,
        tryKeyboard: false,
        hostHash: 'sha256',
        hostVerifier: (hash) => pins.has(hash),
        readyTimeout: 15000,
        keepaliveInterval: 10000,
        keepaliveCountMax: 2,
      })
    }
    try {
      child = signerProcess(lifetime)
      child.on('error', fail).once('close', fail)
      child.stdin.on('error', fail)
      protocol.on('data', (packet) => {
        if (!ended) child.stdin.write(packet.toString('base64') + '\n')
      })
      child.stdout.on('error', fail).setEncoding('ascii')
      child.stdout.on('data', (chunk) => {
        if (ended) return
        buffer += chunk
        if (buffer.length > 65536) return fail()
        const pos = buffer.indexOf('\n')
        if (pos === -1) return
        const line = buffer.slice(0, pos).replace(/\r$/, '')
        buffer = buffer.slice(pos + 1)
        if (buffer) return fail()
        if (stage === 0) {
          if (!/^guest-pins(?: [0-9a-f]{64}){1,32}$/.test(line)) return fail()
          stage++
          void connect(new Set(line.split(' ').slice(1))).catch(fail)
          return
        }
        const packet = Buffer.from(line, 'base64')
        if (
          stage > 2 ||
          packet.length < 5 ||
          packet.length > 32772 ||
          packet[4] !== [0, 12, 14][stage] ||
          packet.readUInt32BE(0) !== packet.length - 4
        )
          return fail()
        stage++
        try {
          protocol.write(packet)
        } catch {
          fail()
        }
      })
    } catch {
      fail()
    }
  })
}
