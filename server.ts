import { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"

const HERE = dirname(fileURLToPath(import.meta.url))
const HELPER = join(HERE, "speak.py")
const LOG_FILE = join(tmpdir(), "opencode-voz.log")
const STATE_FILE = join(tmpdir(), "opencode-voz-state.json")
const LOCK_DIR = join(tmpdir(), "opencode-voz-locks")

const VOICE = process.env.VOZ_VOICE || "es-ES-ElviraNeural"
const RATE = process.env.VOZ_RATE || "+0%"
const MAX_CHARS = Number(process.env.VOZ_MAX_CHARS || 3000)

const LOCAL_PYTHONS: string[] = process.env.LOCALAPPDATA
  ? [
      join(process.env.LOCALAPPDATA, "Python", "pythoncore-3.15-64", "python.exe"),
      join(process.env.LOCALAPPDATA, "Programs", "Python", "Python315", "python.exe"),
    ]
  : []

const PYTHON_CANDIDATES: string[] = [
  process.env.VOZ_PYTHON || "",
  ...LOCAL_PYTHONS,
  "python",
].filter((p) => p.length > 0)

function log(line: string) {
  try {
    appendFileSync(LOG_FILE, `${new Date().toISOString()} [pid ${process.pid}] ${line}\n`)
  } catch {
    // sin log no pasa nada
  }
}

function isEnabled(): boolean {
  try {
    const raw = readFileSync(STATE_FILE, "utf8")
    const state = JSON.parse(raw)
    if (typeof state?.enabled === "boolean") return state.enabled
  } catch {
    // sin archivo de estado: activado por defecto
  }
  return true
}

function setEnabled(enabled: boolean) {
  try {
    writeFileSync(STATE_FILE, JSON.stringify({ enabled }), "utf8")
  } catch (e: any) {
    log(`no se pudo guardar estado: ${e?.message ?? e}`)
  }
}

/** Candado atomico por mensaje: solo una instancia del plugin lee cada respuesta. */
function claimMessage(messageID: string): boolean {
  try {
    mkdirSync(LOCK_DIR, { recursive: true })
    const lockPath = join(LOCK_DIR, `${messageID}.lock`)
    const fd = openSync(lockPath, "wx")
    closeSync(fd)
    return true
  } catch {
    return false
  }
}

function cleanupOldLocks() {
  try {
    const now = Date.now()
    for (const name of readdirSync(LOCK_DIR)) {
      const p = join(LOCK_DIR, name)
      if (now - statSync(p).mtimeMs > 60 * 60 * 1000) {
        try {
          unlinkSync(p)
        } catch {
          // ignorar
        }
      }
    }
  } catch {
    // ignorar
  }
}

/** Limpia markdown para que la voz suene natural y omite bloques de codigo. */
function cleanForSpeech(markdown: string): string {
  let t = markdown
  t = t.replace(/```[\s\S]*?```/g, " (bloque de codigo omitido) ")
  t = t.replace(/`([^`]*)`/g, "$1")
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  t = t.replace(/https?:\/\/\S+/g, " enlace ")
  t = t.replace(/<[^>]+>/g, " ")
  t = t.replace(/^\s{0,3}#{1,6}\s+/gm, "")
  t = t.replace(/^\s*[-*+]\s+/gm, "")
  t = t.replace(/^\s*\d+\.\s+/gm, "")
  t = t.replace(/^\s*>\s?/gm, "")
  t = t.replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, "")
  t = t.replace(/\|/g, ", ")
  t = t.replace(/[*_~]{1,3}/g, "")
  t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
  t = t.replace(/[ \t]+/g, " ")
  t = t.replace(/\n{2,}/g, ". ")
  t = t.replace(/\n/g, ", ")
  t = t.replace(/(\s*\.\s*){2,}/g, ". ")
  t = t.replace(/\s+([,.;:!?])/g, "$1")
  t = t.replace(/\s{2,}/g, " ").trim()

  if (t.length > MAX_CHARS) {
    const cut = t.lastIndexOf(" ", MAX_CHARS)
    t = t.slice(0, cut > 0 ? cut : MAX_CHARS) + " ... respuesta larga, el resto esta en la pantalla."
  }
  return t
}

function pickPython(): string {
  for (const p of PYTHON_CANDIDATES) {
    if (p === "python" || existsSync(p)) return p
  }
  return "python"
}

function speakText(text: string): Promise<void> {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }

    const python = pickPython()
    const child = spawn(python, [HELPER], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    })

    let stderr = ""
    child.stderr?.on("data", (d: any) => {
      stderr += String(d)
    })
    child.on("error", (e: any) => {
      log(`error al lanzar python (${python}): ${e?.message ?? e}`)
      finish()
    })
    child.on("close", (code: any) => {
      if (code !== 0) log(`speak.py termino con codigo ${code}: ${stderr.trim().slice(0, 400)}`)
      finish()
    })

    try {
      child.stdin?.write(JSON.stringify({ text, voice: VOICE, rate: RATE }))
      child.stdin?.end()
    } catch (e: any) {
      log(`error escribiendo a speak.py: ${e?.message ?? e}`)
      finish()
    }
  })
}

export default Plugin.define({
  id: "voz",
  async setup(ctx: any) {
    log(`plugin voz cargado (${HERE}) pid=${process.pid}`)
    cleanupOldLocks()

    // Cola para no solapar audios dentro de esta instancia
    const queue: string[] = []
    let busy = false
    const drain = async () => {
      if (busy) return
      busy = true
      try {
        while (queue.length > 0) {
          const next = queue.shift()!
          await speakText(next)
        }
      } finally {
        busy = false
      }
    }
    const enqueue = (text: string) => {
      if (queue.length > 10) queue.shift()
      queue.push(text)
      void drain()
    }

    // Comando /voz [on|off|estado]
    try {
      await ctx.command.transform((editor: any) => {
        editor.add({
          name: "voz",
          description: "Activa o desactiva la lectura en voz alta (/voz on | off | estado)",
          execute: async ({ sessionID, prompt }: any) => {
            const raw = String(prompt?.text ?? "")
              .trim()
              .toLowerCase()
              .replace(/^\/voz\s*/, "")
            let result = ""
            let enabled: boolean
            if (raw === "on" || raw === "activar" || raw === "si" || raw === "sí") {
              enabled = true
            } else if (raw === "off" || raw === "desactivar" || raw === "no") {
              enabled = false
            } else if (raw === "estado" || raw === "status") {
              enabled = isEnabled()
              result = enabled ? "la lectura en voz alta esta activada" : "la lectura en voz alta esta desactivada"
            } else {
              enabled = !isEnabled()
            }
            if (!result) {
              setEnabled(enabled)
              result = enabled ? "lectura en voz alta activada" : "lectura en voz alta desactivada"
            }
            log(`comando /voz (${raw || "toggle"}) -> ${enabled}`)
            try {
              await ctx.session.synthetic({ sessionID, text: `Voz: ${result}.` })
            } catch (e: any) {
              log(`synthetic fallo: ${e?.message ?? e}`)
            }
          },
        })
      })
    } catch (e: any) {
      log(`no se pudo registrar el comando /voz: ${e?.message ?? e}`)
    }

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.execution.succeeded"],
          signal: controller.signal,
        })) {
          try {
            const sessionID = event?.data?.sessionID
            if (!sessionID) continue
            if (!isEnabled()) continue

            const session = await ctx.session.get({ sessionID })
            if (session?.parentID) continue // no leer subagentes

            const messages = await ctx.session.context({ sessionID })
            let last: any
            for (let i = messages.length - 1; i >= 0; i--) {
              if (messages[i]?.type === "assistant") {
                last = messages[i]
                break
              }
            }
            if (!last) continue

            const parts: string[] = []
            for (const c of last.content ?? []) {
              if (c?.type === "text" && typeof c.text === "string") parts.push(c.text)
            }
            const speech = cleanForSpeech(parts.join("\n"))
            if (!speech) continue

            if (!claimMessage(String(last.id))) continue // otra instancia ya lo reclamo
            log(`leer session=${sessionID} msg=${last.id} chars=${speech.length}`)
            enqueue(speech)
          } catch (e: any) {
            log(`error procesando evento: ${e?.message ?? e}`)
          }
        }
      } catch (e: any) {
        if (e?.name !== "AbortError") log(`suscripcion terminada: ${e?.message ?? e}`)
      }
    })()

    return () => {
      controller.abort()
    }
  },
})
