// ════════════════════════════════════════════════════════════
// services/controllerService.ts — Wi-Fi 遥控器服务
// 启动 HTTP 服务器，手机/平板访问网页即可遥控终端
// 架构: HTTP 网页 + SSE 推送 + POST 接收输入（零依赖）
// ════════════════════════════════════════════════════════════
import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { networkInterfaces } from 'os';
import { EventEmitter } from 'events';

/**
 * 获取局域网 IP（过滤虚拟网卡，避免返回 VMware/Hyper-V/WSL 地址）
 *
 * 问题：手机连不上 controller 的最常见原因——getLocalIP 返回了
 *   虚拟网卡的 IP（如 172.x 的 WSL 网段、192.168.56.x 的 VirtualBox），
 *   手机根本不在那个网段。
 *   解决：只返回"物理网卡"的 IP，跳过已知虚拟适配器名称。
 */
export function getLocalIP(): string {
  const all = getAllLocalIPs();
  return all[0] ?? '127.0.0.1';
}

/**
 * 列出所有可用的物理局域网 IP（按优先级排序）
 * 跳过：internal 回环、虚拟网卡（VMware/Hyper-V/WSL/VirtualBox/Docker）
 */
export function getAllLocalIPs(): string[] {
  const nets = networkInterfaces();
  const ips: string[] = [];
  // 已知虚拟/容器网卡的名称前缀（不区分大小写）
  // 命中即跳过，避免手机连不上
  const VIRTUAL_PREFIXES = [
    'vmware', 'vmnet', 'virtualbox', 'vbox',
    'hyper-v', 'vethernet', 'docker', 'wsl',
    'tap-', 'tun-', 'isatap', 'teredo',
    'loopback', 'bluetooth',
  ];
  const isVirtual = (name: string) => {
    const lower = name.toLowerCase();
    return VIRTUAL_PREFIXES.some(p => lower.includes(p));
  };
  for (const name of Object.keys(nets)) {
    if (isVirtual(name)) continue;
    for (const net of nets[name] || []) {
      if (net.family !== 'IPv4') continue;
      if (net.internal) continue;
      // 跳过 link-local (169.254.x.x) 和自动私有地址
      if (net.address.startsWith('169.254.')) continue;
      ips.push(net.address);
    }
  }
  return ips;
}

/**
 * Windows 防火墙快速放行提示
 * 手机连不上的第二大原因：Windows 防火墙拦截了入站连接。
 * 返回需要用户执行的命令（null 表示非 Windows 或无需处理）。
 */
export function getFirewallHint(port: number): string | null {
  if (process.platform !== 'win32') return null;
  return `Add-MpPreference -ExclusionProcess "node.exe"; ` +
    `netsh advfirewall firewall add rule name="FM-Controller-${port}" dir=in action=allow protocol=TCP localport=${port}`;
}

/** 遥控器按键类型 */
export interface ControllerInput {
  type: 'key' | 'text' | 'mic' | 'paste' | 'pause';
  key?: string;       // 'up' | 'down' | 'left' | 'right' | 'enter' | 'newline' | 'escape' | 'tab' | 'backspace'
  text?: string;      // 文本输入
  micText?: string;   // 麦克风识别结果
}

/** 遥控器服务器 */
export class ControllerServer extends EventEmitter {
  private server: ReturnType<typeof createServer> | null = null;
  private sseClients: Set<ServerResponse> = new Set();
  private port: number = 0;
  private url: string = '';
  private connected: boolean = false;

  /** 启动服务器 */
  start(preferredPort: number = 0): Promise<{ port: number; url: string }> {
    return new Promise((resolve, reject) => {
      this.server = createServer((req, res) => this.handleRequest(req, res));

      this.server.on('error', reject);

      this.server.listen(preferredPort, '0.0.0.0', () => {
        const addr = this.server!.address();
        this.port = typeof addr === 'object' && addr ? addr.port : preferredPort;
        const ip = getLocalIP();
        this.url = `http://${ip}:${this.port}`;
        resolve({ port: this.port, url: this.url });
      });
    });
  }

  /** 停止服务器 */
  stop() {
    for (const client of this.sseClients) {
      try { client.end(); } catch {}
    }
    this.sseClients.clear();
    this.server?.close();
    this.server = null;
    this.connected = false;
  }

  /** 推送状态到所有网页客户端 */
  broadcast(event: string, data: any) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try { client.write(msg); } catch {}
    }
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse) {
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    // ── GET / → 网页 ──
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(CONTROLLER_HTML);
      return;
    }

    // ── GET /events → SSE 流 ──
    if (req.method === 'GET' && req.url === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
      res.write(': connected\n\n');
      this.sseClients.add(res);
      if (!this.connected) {
        this.connected = true;
        this.emit('connect');
      }
      req.on('close', () => {
        this.sseClients.delete(res);
        if (this.sseClients.size === 0) {
          this.connected = false;
          this.emit('disconnect');
        }
      });
      return;
    }

    // ── POST /input → 接收遥控器输入 ──
    if (req.method === 'POST' && req.url === '/input') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const input: ControllerInput = JSON.parse(body);
          this.emit('input', input);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.writeHead(400);
          res.end('bad request');
        }
      });
      return;
    }

    res.writeHead(404);
    res.end('not found');
  }
}

// ════════════════════════════════════════════════════════════
// 遥控器网页 HTML（响应式 · 方块风 · 中英文 · 不滑动 · 马达反馈）
// ════════════════════════════════════════════════════════════
const CONTROLLER_HTML = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<title>FM Controller</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
  :root {
    --bg:#0a0a0a; --surface:#141414; --surface2:#1e1e1e;
    --brand:#00d4ff; --accent:#ff8c00; --err:#ff4757;
    --text:#e8e8e8; --sub:#888; --border:#2a2a2a;
  }
  html,body { height:100%; overflow:hidden; background:var(--bg); color:var(--text);
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
    -webkit-font-smoothing:antialiased; user-select:none; }
  .app { height:100dvh; display:flex; flex-direction:column; padding:env(safe-area-inset-top) 12px env(safe-area-inset-bottom) 12px; gap:8px; }

  /* 顶栏 */
  .topbar { display:flex; align-items:center; justify-content:space-between; flex-shrink:0; padding:6px 0; }
  .topbar .logo { font-weight:800; font-size:14px; letter-spacing:1px; color:var(--brand); }
  .topbar .lang-btn { background:var(--surface2); border:1px solid var(--border); color:var(--text);
    padding:4px 10px; font-size:12px; font-weight:700; cursor:pointer; border-radius:4px; }

  /* 状态 */
  .status { flex-shrink:0; text-align:center; font-size:11px; color:var(--sub); padding:2px 0; }
  .status.ok { color:var(--brand); }

  /* 麦克风区 */
  .mic-area { flex-shrink:0; background:var(--surface); border:1px solid var(--border); padding:8px 10px; border-radius:4px; display:flex; flex-direction:column; gap:6px; }
  .mic-row { display:flex; align-items:center; gap:8px; }
  .mic-btn { width:42px; height:42px; border:none; border-radius:6px; font-size:18px; cursor:pointer;
    background:var(--surface2); color:var(--text); border:1px solid var(--border); display:flex; align-items:center; justify-content:center; flex-shrink:0; }
  .mic-btn.rec { background:var(--err); color:#fff; animation:pulse 1s infinite; }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:.6} }
  .mic-text { flex:1; font-size:13px; color:var(--text); min-height:20px; line-height:1.3; }
  .mic-text.placeholder { color:var(--sub); }

  /* 输入框 */
  .input-area { flex-shrink:0; display:flex; gap:6px; }
  .input-area input { flex:1; background:var(--surface); border:1px solid var(--border); color:var(--text);
    padding:10px 12px; font-size:15px; border-radius:4px; outline:none; }
  .input-area input:focus { border-color:var(--brand); }
  .send-btn { background:var(--brand); color:#000; border:none; padding:0 16px; font-size:14px; font-weight:700;
    border-radius:4px; cursor:pointer; flex-shrink:0; }

  /* 方向键 */
  .dpad { flex:1; display:flex; align-items:center; justify-content:center; gap:20px; min-height:0; }
  .dpad-grid { display:grid; grid-template-columns:repeat(3,56px); grid-template-rows:repeat(3,56px); gap:6px; }
  .dbtn { background:var(--surface); border:1px solid var(--border); color:var(--text); font-size:20px;
    border-radius:6px; display:flex; align-items:center; justify-content:center; cursor:pointer;
    transition:background .08s, transform .08s; -webkit-user-select:none; }
  .dbtn:active { background:var(--brand); color:#000; transform:scale(.92); }
  .dbtn.center { background:var(--surface2); font-size:13px; font-weight:700; }

  /* 动作键 */
  .actions { flex-shrink:0; display:flex; gap:6px; }
  .abtn { flex:1; background:var(--surface); border:1px solid var(--border); color:var(--text);
    padding:11px 0; font-size:12px; font-weight:700; border-radius:4px; cursor:pointer; text-align:center;
    transition:background .08s, transform .08s; }
  .abtn:active { transform:scale(.95); }
  .abtn.enter { background:var(--brand); color:#000; }
  .abtn.pause { background:var(--surface2); color:var(--accent); }
  .abtn.paste { background:var(--surface2); }

  /* 隐藏滚动 */
  ::-webkit-scrollbar { display:none; }
</style>
</head>
<body>
<div class="app">
  <!-- 顶栏 -->
  <div class="topbar">
    <span class="logo">FM CONTROLLER</span>
    <button class="lang-btn" id="langBtn">EN</button>
  </div>

  <!-- 状态 -->
  <div class="status" id="status">连接中…</div>

  <!-- 麦克风 -->
  <div class="mic-area">
    <div class="mic-row">
      <button class="mic-btn" id="micBtn">🎙</button>
      <div class="mic-text placeholder" id="micText" data-i18n="micHint">按住说话，松开发送</div>
    </div>
  </div>

  <!-- 输入框 -->
  <div class="input-area">
    <input type="text" id="textInput" data-i18n-ph="inputPh" placeholder="输入消息…" autocomplete="off" autocapitalize="off">
    <button class="send-btn" data-action="send" data-i18n="send">发送</button>
  </div>

  <!-- 方向键 -->
  <div class="dpad">
    <div class="dpad-grid">
      <div></div>
      <button class="dbtn" data-action="key" data-key="up">▲</button>
      <div></div>
      <button class="dbtn" data-action="key" data-key="left">◀</button>
      <button class="dbtn center" data-action="key" data-key="enter">OK</button>
      <button class="dbtn" data-action="key" data-key="right">▶</button>
      <div></div>
      <button class="dbtn" data-action="key" data-key="down">▼</button>
      <div></div>
    </div>
  </div>

  <!-- 动作键 -->
  <div class="actions">
    <button class="abtn enter" data-action="key" data-key="enter" data-i18n="enter">Enter</button>
    <button class="abtn" data-action="key" data-key="newline" data-i18n="newline">换行</button>
    <button class="abtn pause" data-action="key" data-key="pause" data-i18n="pause">暂停</button>
    <button class="abtn paste" data-action="paste" data-i18n="paste">粘贴</button>
    <button class="abtn" data-action="key" data-key="escape" data-i18n="esc">Esc</button>
  </div>
</div>

<script>
  // ── i18n ──
  var I18N = {
    zh: { micHint:'按住说话，松开发送', inputPh:'输入消息…', send:'发送', enter:'Enter', newline:'换行', pause:'暂停', paste:'粘贴', esc:'Esc', connected:'已连接', connecting:'连接中…', disconnected:'已断开', micResult:'识别结果' },
    en: { micHint:'Hold to speak, release to send', inputPh:'Type message…', send:'Send', enter:'Enter', newline:'Newline', pause:'Pause', paste:'Paste', esc:'Esc', connected:'Connected', connecting:'Connecting…', disconnected:'Disconnected', micResult:'Recognition' }
  };
  var lang = 'zh';
  function toggleLang() {
    lang = lang === 'zh' ? 'en' : 'zh';
    document.getElementById('langBtn').textContent = lang === 'zh' ? 'EN' : '中';
    document.querySelectorAll('[data-i18n]').forEach(function(el) {
      var k = el.getAttribute('data-i18n');
      if (I18N[lang][k]) el.textContent = I18N[lang][k];
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(function(el) {
      var k = el.getAttribute('data-i18n-ph');
      if (I18N[lang][k]) el.placeholder = I18N[lang][k];
    });
  }

  // ── 振动反馈 ──
  function vibrate(ms) { if (navigator.vibrate) navigator.vibrate(ms || 10); }

  // ── AudioContext 解锁：iOS Safari 要求必须在用户手势内 resume ──
  // 首次任意 touch/click 时创建并 resume，之后 SSE 推送音效才能发声
  var audioUnlocked = false;
  function unlockAudio() {
    if (audioUnlocked) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      audioUnlocked = true;
    } catch(e) {}
  }
  // 首次 touchstart/click 解锁（capture 阶段，最早执行）
  document.addEventListener('touchstart', unlockAudio, { capture:true, once:true });
  document.addEventListener('click', unlockAudio, { capture:true, once:true });

  // ── 移动端可靠点击：touchstart 优先触发，避免 300ms 延迟 ──
  // 给所有 .dbtn / .abtn / .send-btn / .mic-btn 绑定 touchstart
  // touchstart 触发后阻止 click 重复执行
  function bindTouch(el, handler) {
    var fired = false;
    el.addEventListener('touchstart', function(e) {
      e.preventDefault();
      fired = true;
      handler();
      setTimeout(function() { fired = false; }, 300);
    }, { passive:false });
    el.addEventListener('click', function(e) {
      if (fired) { e.preventDefault(); return; }
      handler();
    });
  }

  // ── 发送按键 ──
  function sendKey(k) {
    vibrate(15);
    unlockAudio();
    fetch('/input', { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ type:'key', key:k }) });
  }

  // ── 发送文本 ──
  function sendText() {
    var input = document.getElementById('textInput');
    var text = input.value.trim();
    if (!text) return;
    vibrate(20);
    unlockAudio();
    fetch('/input', { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ type:'text', text:text }) });
    input.value = '';
  }

  // ── 粘贴 ──
  async function doPaste() {
    vibrate(15);
    unlockAudio();
    try {
      var text = await navigator.clipboard.readText();
      if (text) {
        fetch('/input', { method:'POST', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({ type:'paste', text:text }) });
      }
    } catch(e) {}
  }

  // ── 输入框 Enter 发送 ──
  document.getElementById('textInput').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') { e.preventDefault(); sendText(); }
  });

  // ── 按钮统一绑定（touchstart 优先，移动端无延迟）──
  // 用 data-action + data-key 属性，JS 集中绑定，避免 inline onclick 的 300ms 延迟
  document.querySelectorAll('[data-action]').forEach(function(el) {
    var action = el.getAttribute('data-action');
    var key = el.getAttribute('data-key');
    bindTouch(el, function() {
      if (action === 'send') sendText();
      else if (action === 'paste') doPaste();
      else if (action === 'key') sendKey(key);
    });
  });
  // 麦克风按钮单独绑
  bindTouch(document.getElementById('micBtn'), toggleMic);
  // 语言切换按钮
  bindTouch(document.getElementById('langBtn'), toggleLang);

  // ── 麦克风（Web Speech API）──
  var recognition = null;
  var isRecording = false;
  var micBtn = document.getElementById('micBtn');
  var micText = document.getElementById('micText');

  function setupRec() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      recognition = new SR();
      recognition.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.onresult = function(e) {
        var transcript = '';
        for (var i = e.resultIndex; i < e.results.length; i++) {
          transcript += e.results[i][0].transcript;
        }
        micText.textContent = transcript;
        micText.classList.remove('placeholder');
        if (e.results[e.results.length-1].isFinal) {
          // 识别完成 → 自动填入输入框 + 发送
          var finalText = transcript.trim();
          if (finalText) {
            document.getElementById('textInput').value = finalText;
            vibrate(30);
            fetch('/input', { method:'POST', headers:{'Content-Type':'application/json'},
              body: JSON.stringify({ type:'mic', micText:finalText }) });
          }
        }
      };
      recognition.onerror = function() { stopMic(); };
      recognition.onend = function() { stopMic(); };
    }
  }

  function toggleMic() {
    if (!recognition) setupRec();
    if (!recognition) { micText.textContent = '不支持语音识别'; return; }
    if (isRecording) {
      recognition.stop();
      stopMic();
    } else {
      recognition.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
      try {
        recognition.start();
        isRecording = true;
        micBtn.classList.add('rec');
        micBtn.textContent = '⏹';
        micText.textContent = I18N[lang].micHint;
        micText.classList.add('placeholder');
        vibrate(20);
      } catch(e) { stopMic(); }
    }
  }

  function stopMic() {
    isRecording = false;
    micBtn.classList.remove('rec');
    micBtn.textContent = '🎙';
  }

  // ── SSE 连接 ──
  var statusEl = document.getElementById('status');
  function connect() {
    statusEl.textContent = I18N[lang].connecting;
    var es = new EventSource('/events');
    es.onopen = function() {
      statusEl.textContent = I18N[lang].connected;
      statusEl.classList.add('ok');
    };
    es.onerror = function() {
      statusEl.textContent = I18N[lang].disconnected;
      statusEl.classList.remove('ok');
      es.close();
      setTimeout(connect, 2000);
    };
    // 接收服务器推送的状态
    es.addEventListener('status', function(e) {
      try { var d = JSON.parse(e.data); if (d.text) statusEl.textContent = d.text; } catch {}
    });
    // ── 服务器推送：播放音效（手机也要响）──
    es.addEventListener('sound', function(e) {
      try { var d = JSON.parse(e.data); playSoundMobile(d.kind); } catch {}
    });
    // ── 服务器推送：震动马达（手机端）──
    es.addEventListener('vibrate', function(e) {
      try {
        var d = JSON.parse(e.data);
        var ms = { short:15, long:200, double:[30,40,30] }[d.pattern] || 15;
        vibrate(ms);
      } catch {}
    });
  }
  connect();

  // ── 手机端音效播放（Web Audio API，无外部依赖）──
  // 不同 kind 用不同频率，模拟"ding~"完成音、低沉错误音、轻提示音
  var audioCtx = null;
  function playSoundMobile(kind) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var now = audioCtx.currentTime;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.connect(gain); gain.connect(audioCtx.destination);
      // 微波炉 ding~ 完成音：880Hz 短促上扬
      // 错误音：220Hz 低沉
      // 通知音：660Hz 轻快
      if (kind === 'complete') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.exponentialRampToValueAtTime(1320, now + 0.12);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.start(now); osc.stop(now + 0.4);
      } else if (kind === 'error') {
        osc.type = 'square';
        osc.frequency.setValueAtTime(220, now);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.start(now); osc.stop(now + 0.5);
      } else { // notify
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.start(now); osc.stop(now + 0.2);
      }
    } catch(e) {}
  }

  // ── 防止滑动 ──
  document.addEventListener('touchmove', function(e) { e.preventDefault(); }, { passive:false });
</script>
</body>
</html>`;
