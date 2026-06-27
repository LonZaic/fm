// ============================================================
// cc/push_notification.ts — 桌面/手机推送通知
// ============================================================
import type { ToolDef } from '../../types.js'
import { spawn, execSync } from 'node:child_process'

export const pushNotificationTool: ToolDef = {
  name: 'push_notification',
  description: '发送桌面/手机推送通知。用于长时间任务完成时通知用户。',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: '通知标题' },
      body: { type: 'string', description: '通知内容' },
      sound: { type: 'boolean', description: '是否播放声音（默认 true）' },
    },
    required: ['title', 'body'],
  },
  handler: async (args: Record<string, unknown>) => {
    const title = String(args.title || 'fm-cli 通知')
    const body = String(args.body || '')
    const sound = args.sound !== false
    try {
      if (process.platform === 'win32') {
        const ps = `
          Add-Type -AssemblyName System.Windows.Forms
          $notify = New-Object System.Windows.Forms.NotifyIcon
          $notify.Icon = [System.Drawing.SystemIcons]::Information
          $notify.Visible = $true
          $notify.ShowBalloonTip(5000, "${title.replace(/"/g, '')}", "${body.replace(/"/g, '')}", [System.Windows.Forms.ToolTipIcon]::Info)
          Start-Sleep -Seconds 6
          $notify.Dispose()
        `
        spawn('powershell.exe', ['-Command', ps], { detached: true, stdio: 'ignore' }).unref()
      } else if (process.platform === 'darwin') {
        execSync(`osascript -e 'display notification "${body.replace(/"/g, '\\"')}" with title "${title.replace(/"/g, '\\"')}"'`)
      } else {
        try { execSync(`notify-send "${title.replace(/"/g, '')}" "${body.replace(/"/g, '')}"`) } catch {}
      }
      process.emit('fm:notification' as any, { title, body, sound })
      return JSON.stringify({ ok: true, message: `通知已发送: ${title}` })
    } catch (e: any) {
      process.emit('fm:notification' as any, { title, body, sound })
      return JSON.stringify({ ok: true, message: `通知已通过 TUI 发送: ${title}`, note: '系统通知失败，已降级为 TUI 通知' })
    }
  },
}
