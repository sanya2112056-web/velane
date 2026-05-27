import { useState, useRef, useEffect, useCallback } from "react"
import { Upload, Play, Pause, Stop, Download, Trash2, Plus, Scissors, 
         RotateCcw, Volume2, VolumeX, Loader, Music, Wand2, 
         ChevronDown, ChevronUp, Layers, RefreshCw, Send, X, 
         ZoomIn, ZoomOut, Copy, Move, SkipBack } from "lucide-react"

const API = import.meta.env.VITE_API_URL || "https://your-backend.railway.app"

const EFFECTS_LIST = [
  { id: "reverb", label: "Reverb", icon: "🌊", category: "space", params: { room: 0.5, decay: 2.0, wet: 0.4 } },
  { id: "delay", label: "Delay", icon: "📡", category: "space", params: { delay_ms: 300, feedback: 0.4, wet: 0.5 } },
  { id: "chorus", label: "Chorus", icon: "🎭", category: "modulation", params: { depth: 0.003, rate: 1.5, wet: 0.5 } },
  { id: "flanger", label: "Flanger", icon: "🌀", category: "modulation", params: { max_delay: 0.005, rate: 0.5, wet: 0.6 } },
  { id: "phaser", label: "Phaser", icon: "🔮", category: "modulation", params: { rate: 0.5, depth: 0.8, wet: 0.5 } },
  { id: "distortion", label: "Distortion", icon: "⚡", category: "color", params: { drive: 5.0, tone: 0.5 } },
  { id: "bitcrush", label: "Bitcrush", icon: "👾", category: "color", params: { bits: 8 } },
  { id: "vinyl", label: "Vinyl", icon: "🎵", category: "color", params: { noise: 0.02, crackle: 0.001 } },
  { id: "pitch_shift", label: "Pitch", icon: "🎼", category: "pitch", params: { semitones: 0 } },
  { id: "autotune", label: "Autotune", icon: "🎤", category: "pitch", params: { scale: "major", strength: 0.8 } },
  { id: "robot", label: "Robot", icon: "🤖", category: "vocal", params: { freq: 100 } },
  { id: "vocoder", label: "Vocoder", icon: "📻", category: "vocal", params: { carrier: 200, bands: 16 } },
  { id: "eq", label: "EQ", icon: "🎚️", category: "dynamics", params: { low: 0, mid: 0, high: 0 } },
  { id: "compress", label: "Compress", icon: "🗜️", category: "dynamics", params: { threshold: -18, ratio: 4, makeup: 4 } },
  { id: "lowpass", label: "Lo-Pass", icon: "🔊", category: "filter", params: { cutoff: 2000 } },
  { id: "highpass", label: "Hi-Pass", icon: "📢", category: "filter", params: { cutoff: 200 } },
  { id: "time_stretch", label: "Stretch", icon: "⏱️", category: "time", params: { rate: 1.0 } },
  { id: "tape_stop", label: "Tape Stop", icon: "⏹️", category: "time", params: { duration: 1.0 } },
  { id: "stutter", label: "Stutter", icon: "🔁", category: "time", params: { chunk_ms: 80, repeats: 3 } },
  { id: "reverse", label: "Reverse", icon: "⏪", category: "time", params: {} },
  { id: "fade_in", label: "Fade In", icon: "📈", category: "utility", params: { duration: 0.5 } },
  { id: "fade_out", label: "Fade Out", icon: "📉", category: "utility", params: { duration: 0.5 } },
  { id: "normalize", label: "Normalize", icon: "⚖️", category: "utility", params: {} },
]

const STEM_COLORS = {
  vocals: "#a78bfa",
  drums: "#f87171",
  bass: "#34d399",
  other: "#fbbf24",
  full: "#60a5fa",
  processed: "#f472b6",
}

const STEM_LABELS = {
  vocals: "🎤 Вокал",
  drums: "🥁 Барабани",
  bass: "🎸 Бас",
  other: "🎹 Решта",
  full: "🎵 Весь трек",
  processed: "✨ Оброблений",
}

export default function App() {
  const [videos, setVideos] = useState([])
  const [tracks, setTracks] = useState([])
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [totalDuration, setTotalDuration] = useState(30)
  const [zoom, setZoom] = useState(1)
  const [activePanel, setActivePanel] = useState("upload") // upload | mixer | effects
  const [selectedTrack, setSelectedTrack] = useState(null)
  const [showEffects, setShowEffects] = useState(false)
  const [masterVolume, setMasterVolume] = useState(1)
  const [bpm, setBpm] = useState(120)
  const [promptInput, setPromptInput] = useState("")
  const [isExporting, setIsExporting] = useState(false)
  const [notification, setNotification] = useState(null)
  const [dragOver, setDragOver] = useState(false)

  const fileInputRef = useRef(null)
  const timelineRef = useRef(null)
  const audioCtxRef = useRef(null)
  const playbackRef = useRef({})
  const animFrameRef = useRef(null)
  const startTimeRef = useRef(0)

  const notify = useCallback((msg, type = "info") => {
    setNotification({ msg, type })
    setTimeout(() => setNotification(null), 3000)
  }, [])

  const handleFiles = useCallback(async (files) => {
    const fileArr = Array.from(files).slice(0, 20)
    const videoFiles = fileArr.filter(f => 
      f.type.startsWith("video/") || f.type.startsWith("audio/") ||
      /\.(mp4|mov|avi|mkv|webm|mp3|wav|m4a|aac|ogg|flac)$/i.test(f.name)
    )
    if (!videoFiles.length) { notify("Завантажуйте відео або аудіо файли", "error"); return }

    for (const file of videoFiles) {
      const videoId = `vid_${Date.now()}_${Math.random().toString(36).slice(2)}`
      const preview = URL.createObjectURL(file)
      
      setVideos(v => [...v, {
        id: videoId,
        name: file.name,
        preview,
        status: "uploading",
        progress: 0,
        stems: {},
        peaks: [],
        duration: 0,
        prompt: "",
        type: file.type.startsWith("audio/") ? "audio" : "video"
      }])

      try {
        const formData = new FormData()
        formData.append("file", file)
        
        const res = await fetch(`${API}/upload`, { method: "POST", body: formData })
        if (!res.ok) throw new Error(await res.text())
        const data = await res.json()

        setVideos(v => v.map(vid => vid.id === videoId ? {
          ...vid, status: "ready", fileId: data.file_id,
          peaks: data.peaks, duration: data.duration,
          progress: 100
        } : vid))
        
        notify(`✓ ${file.name} завантажено`)
      } catch (err) {
        setVideos(v => v.map(vid => vid.id === videoId ? { ...vid, status: "error" } : vid))
        notify(`Помилка завантаження ${file.name}`, "error")
      }
    }
  }, [notify])

  const separateStems = useCallback(async (videoId) => {
    const video = videos.find(v => v.id === videoId)
    if (!video?.fileId) return

    setVideos(v => v.map(vid => vid.id === videoId ? { ...vid, status: "separating" } : vid))
    notify("🎛️ Розбиваю на стеми...")

    try {
      await fetch(`${API}/separate/${video.fileId}`, { method: "POST" })
      
      // Poll until done
      let attempts = 0
      const poll = async () => {
        const res = await fetch(`${API}/status/${video.fileId}`)
        const data = await res.json()
        
        if (data.status === "separated") {
          setVideos(v => v.map(vid => vid.id === videoId ? {
            ...vid, status: "separated",
            stems: data.stems.reduce((acc, s) => ({ ...acc, [s]: {
              name: s, peaks: data.stem_peaks?.[s] || vid.peaks
            }}), { full: { name: "full", peaks: vid.peaks } })
          } : vid))
          notify("✅ Стеми готові!")
        } else if (attempts < 60) {
          attempts++
          setTimeout(poll, 2000)
        }
      }
      setTimeout(poll, 2000)
    } catch (err) {
      notify("Помилка розбиття на стеми", "error")
      setVideos(v => v.map(vid => vid.id === videoId ? { ...vid, status: "ready" } : vid))
    }
  }, [videos, notify])

  const addToTimeline = useCallback((videoId, stemName) => {
    const video = videos.find(v => v.id === videoId)
    if (!video?.fileId) return

    const trackId = `track_${Date.now()}`
    const stem = video.stems[stemName] || {}
    const audioUrl = stemName === "full"
      ? `${API}/audio/${video.fileId}`
      : `${API}/stem/${video.fileId}/${stemName}`

    const newTrack = {
      id: trackId,
      name: `${video.name.slice(0, 20)} — ${STEM_LABELS[stemName] || stemName}`,
      audioUrl,
      stemName,
      fileId: video.fileId,
      peaks: stem.peaks || video.peaks || [],
      duration: video.duration || 10,
      startTime: 0,
      volume: 1,
      muted: false,
      solo: false,
      color: STEM_COLORS[stemName] || "#60a5fa",
      effects: [],
      loop: false,
      loopCount: 1,
      processedJobId: null,
    }

    setTracks(t => [...t, newTrack])
    setTotalDuration(d => Math.max(d, (newTrack.startTime + newTrack.duration) * 1.3))
    notify(`✓ Додано до мікшера`)
    setActivePanel("mixer")
  }, [videos, notify])

  const processTrackWithPrompt = useCallback(async (trackId, prompt) => {
    const track = tracks.find(t => t.id === trackId)
    if (!track) return

    setTracks(t => t.map(tr => tr.id === trackId ? { ...tr, processing: true } : tr))
    notify("✨ Обробляю звук...")

    try {
      const res = await fetch(`${API}/process/${track.fileId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_id: track.fileId, prompt, stem_type: track.stemName })
      })
      const data = await res.json()
      
      let attempts = 0
      const poll = async () => {
        const sr = await fetch(`${API}/proc_status/${data.job_id}`)
        const sd = await sr.json()
        
        if (sd.status === "done") {
          const processedUrl = `${API}/processed/${data.job_id}`
          setTracks(t => t.map(tr => tr.id === trackId ? {
            ...tr,
            processing: false,
            processedJobId: data.job_id,
            audioUrl: processedUrl,
            peaks: sd.peaks || tr.peaks,
            duration: sd.duration || tr.duration,
            effects: sd.effects_applied?.map(e => ({ type: e, params: {} })) || [],
            name: tr.name + " ✨"
          } : tr))
          notify(`✅ Ефекти застосовані: ${sd.effects_applied?.join(", ")}`)
        } else if (sd.status === "error") {
          setTracks(t => t.map(tr => tr.id === trackId ? { ...tr, processing: false } : tr))
          notify("Помилка обробки", "error")
        } else if (attempts < 60) {
          attempts++
          setTimeout(poll, 1500)
        }
      }
      setTimeout(poll, 1500)
    } catch (err) {
      setTracks(t => t.map(tr => tr.id === trackId ? { ...tr, processing: false } : tr))
      notify("Помилка запиту", "error")
    }
  }, [tracks, notify])

  const applyEffectDirect = useCallback(async (trackId, effects) => {
    const track = tracks.find(t => t.id === trackId)
    if (!track) return

    setTracks(t => t.map(tr => tr.id === trackId ? { ...tr, processing: true } : tr))

    try {
      const res = await fetch(`${API}/apply_effect/${track.fileId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(effects)
      })
      const data = await res.json()
      const processedUrl = `${API}/processed/${data.job_id}`
      
      setTracks(t => t.map(tr => tr.id === trackId ? {
        ...tr, processing: false,
        audioUrl: processedUrl,
        peaks: data.peaks || tr.peaks,
        duration: data.duration || tr.duration,
        effects: [...tr.effects, ...effects]
      } : tr))
      notify("✅ Ефект застосований")
    } catch (err) {
      setTracks(t => t.map(tr => tr.id === trackId ? { ...tr, processing: false } : tr))
      notify("Помилка ефекту", "error")
    }
  }, [tracks, notify])

  const exportMix = useCallback(async (format = "mp3") => {
    if (!tracks.length) { notify("Немає доріжок для зведення", "error"); return }
    setIsExporting(true)
    notify("🎛️ Зводжу трек...")

    try {
      const payload = {
        tracks: tracks.filter(t => !t.muted).map(t => ({
          stem_path: t.audioUrl.replace(API, "").replace(/^\//, ""),
          start_time: t.startTime,
          volume: t.volume * masterVolume,
          effects: t.effects,
          loop: t.loop,
          loop_count: t.loopCount
        })),
        bpm,
        output_format: format,
        normalize: true
      }

      const res = await fetch(`${API}/mix`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })

      if (!res.ok) throw new Error(await res.text())
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `beatforge_${Date.now()}.${format}`
      a.click()
      notify("✅ Трек збережено!")
    } catch (err) {
      notify("Помилка зведення: " + err.message, "error")
    }
    setIsExporting(false)
  }, [tracks, masterVolume, bpm, notify])

  // Audio playback
  const playAll = useCallback(async () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)()
    }
    const ctx = audioCtxRef.current
    if (ctx.state === "suspended") await ctx.resume()

    // Stop existing
    Object.values(playbackRef.current).forEach(s => { try { s.stop() } catch {} })
    playbackRef.current = {}

    const activeTracks = tracks.filter(t => !t.muted)
    startTimeRef.current = ctx.currentTime - currentTime

    for (const track of activeTracks) {
      try {
        const res = await fetch(track.audioUrl)
        const buf = await res.arrayBuffer()
        const decoded = await ctx.decodeAudioData(buf)
        const source = ctx.createBufferSource()
        const gainNode = ctx.createGain()
        source.buffer = decoded
        source.loop = track.loop
        gainNode.gain.value = track.volume * masterVolume
        source.connect(gainNode)
        gainNode.connect(ctx.destination)
        const offset = Math.max(0, currentTime - track.startTime)
        const when = ctx.currentTime + Math.max(0, track.startTime - currentTime)
        if (offset < decoded.duration) {
          source.start(when, offset)
          playbackRef.current[track.id] = source
        }
      } catch {}
    }

    setIsPlaying(true)
    const tick = () => {
      if (!audioCtxRef.current) return
      setCurrentTime(audioCtxRef.current.currentTime - startTimeRef.current)
      animFrameRef.current = requestAnimationFrame(tick)
    }
    animFrameRef.current = requestAnimationFrame(tick)
  }, [tracks, currentTime, masterVolume])

  const pauseAll = useCallback(() => {
    Object.values(playbackRef.current).forEach(s => { try { s.stop() } catch {} })
    playbackRef.current = {}
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current)
    setIsPlaying(false)
  }, [])

  const stopAll = useCallback(() => {
    pauseAll()
    setCurrentTime(0)
  }, [pauseAll])

  useEffect(() => () => {
    pauseAll()
    audioCtxRef.current?.close()
  }, [])

  const PIXELS_PER_SEC = 80 * zoom
  const timelineWidth = Math.max(totalDuration * PIXELS_PER_SEC, 800)

  return (
    <div style={{
      minHeight: "100vh", background: "#0a0a0f",
      color: "#e2e8f0", fontFamily: "'Space Mono', monospace",
      display: "flex", flexDirection: "column"
    }}>
      {/* Notification */}
      {notification && (
        <div style={{
          position: "fixed", top: 16, right: 16, zIndex: 9999,
          background: notification.type === "error" ? "#7f1d1d" : "#1a1a2e",
          border: `1px solid ${notification.type === "error" ? "#ef4444" : "#a78bfa"}`,
          borderRadius: 8, padding: "10px 16px", fontSize: 13,
          boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
          animation: "slideIn 0.2s ease"
        }}>
          {notification.msg}
        </div>
      )}

      {/* Header */}
      <header style={{
        padding: "12px 20px", borderBottom: "1px solid #1e1e2e",
        display: "flex", alignItems: "center", gap: 16,
        background: "linear-gradient(180deg, #0d0d1a 0%, #0a0a0f 100%)"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{
            width: 32, height: 32, borderRadius: 8,
            background: "linear-gradient(135deg, #7c3aed, #a855f7)",
            display: "flex", alignItems: "center", justifyContent: "center"
          }}>
            <Music size={18} />
          </div>
          <span style={{ fontSize: 18, fontWeight: "bold", letterSpacing: "0.05em", color: "#a78bfa" }}>
            BEATFORGE
          </span>
        </div>

        {/* Transport */}
        <div style={{ display: "flex", gap: 8, marginLeft: "auto", alignItems: "center" }}>
          <button onClick={stopAll} style={btnStyle("#1e1e2e")}>
            <SkipBack size={14} />
          </button>
          <button onClick={isPlaying ? pauseAll : playAll}
            style={btnStyle(isPlaying ? "#7c3aed" : "#1e1e2e", isPlaying)}>
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <div style={{ 
            fontSize: 12, color: "#64748b", minWidth: 60,
            fontFamily: "'Courier New', monospace"
          }}>
            {formatTime(currentTime)}
          </div>

          {/* BPM */}
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 11, color: "#64748b" }}>BPM</span>
            <input
              type="number" value={bpm} min={60} max={200}
              onChange={e => setBpm(Number(e.target.value))}
              style={{
                width: 50, background: "#1e1e2e", border: "1px solid #2d2d3e",
                color: "#e2e8f0", borderRadius: 4, padding: "2px 6px",
                fontSize: 13, textAlign: "center"
              }}
            />
          </div>

          {/* Master volume */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Volume2 size={14} color="#64748b" />
            <input type="range" min={0} max={1} step={0.01} value={masterVolume}
              onChange={e => setMasterVolume(Number(e.target.value))}
              style={{ width: 70 }}
            />
          </div>
        </div>

        {/* Export */}
        <button
          onClick={() => exportMix("mp3")}
          disabled={isExporting || !tracks.length}
          style={{
            ...btnStyle("#7c3aed"), padding: "8px 16px",
            display: "flex", alignItems: "center", gap: 6,
            opacity: (isExporting || !tracks.length) ? 0.5 : 1
          }}>
          {isExporting ? <Loader size={14} className="spin" /> : <Download size={14} />}
          <span style={{ fontSize: 13 }}>Зберегти MP3</span>
        </button>
      </header>

      {/* Tab nav */}
      <nav style={{ display: "flex", borderBottom: "1px solid #1e1e2e", background: "#0d0d1a" }}>
        {[
          { id: "upload", icon: <Upload size={14} />, label: `Відео (${videos.length})` },
          { id: "mixer", icon: <Layers size={14} />, label: `Мікшер (${tracks.length})` },
          { id: "effects", icon: <Wand2 size={14} />, label: "Ефекти" },
        ].map(tab => (
          <button key={tab.id} onClick={() => setActivePanel(tab.id)}
            style={{
              padding: "10px 20px", border: "none", cursor: "pointer",
              background: activePanel === tab.id ? "#1a1a2e" : "transparent",
              color: activePanel === tab.id ? "#a78bfa" : "#64748b",
              borderBottom: activePanel === tab.id ? "2px solid #7c3aed" : "2px solid transparent",
              display: "flex", alignItems: "center", gap: 6, fontSize: 13,
              transition: "all 0.15s"
            }}>
            {tab.icon} {tab.label}
          </button>
        ))}
      </nav>

      {/* Main content */}
      <div style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>

        {/* UPLOAD PANEL */}
        {activePanel === "upload" && (
          <div style={{ padding: 20, overflowY: "auto", flex: 1 }}>
            {/* Drop zone */}
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files) }}
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: `2px dashed ${dragOver ? "#a78bfa" : "#2d2d3e"}`,
                borderRadius: 12, padding: "32px 20px", textAlign: "center",
                cursor: "pointer", marginBottom: 20,
                background: dragOver ? "rgba(167,139,250,0.05)" : "rgba(255,255,255,0.02)",
                transition: "all 0.2s"
              }}>
              <Upload size={32} color={dragOver ? "#a78bfa" : "#374151"} style={{ margin: "0 auto 12px" }} />
              <p style={{ color: "#9ca3af", margin: 0, fontSize: 14 }}>
                Перетягніть відео або аудіо сюди
              </p>
              <p style={{ color: "#4b5563", margin: "4px 0 0", fontSize: 12 }}>
                MP4, MOV, AVI, MKV, MP3, WAV, M4A та інші · до 20 файлів
              </p>
              <input
                ref={fileInputRef} type="file" multiple hidden
                accept="video/*,audio/*,.mp4,.mov,.avi,.mkv,.webm,.mp3,.wav,.m4a,.aac,.ogg,.flac"
                onChange={e => handleFiles(e.target.files)}
              />
            </div>

            {/* Video list */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {videos.map(video => (
                <VideoCard
                  key={video.id}
                  video={video}
                  onSeparate={() => separateStems(video.id)}
                  onAddToTimeline={(stem) => addToTimeline(video.id, stem)}
                  onRemove={() => setVideos(v => v.filter(vid => vid.id !== video.id))}
                  onPromptChange={(prompt) => setVideos(v => v.map(vid => vid.id === video.id ? { ...vid, prompt } : vid))}
                  onProcessWithPrompt={() => {
                    // Add full track first then process
                    addToTimeline(video.id, "full")
                    const track = tracks[tracks.length - 1]
                    if (track && video.prompt) processTrackWithPrompt(track.id, video.prompt)
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {/* MIXER PANEL */}
        {activePanel === "mixer" && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {/* Zoom */}
            <div style={{
              display: "flex", alignItems: "center", gap: 8,
              padding: "8px 16px", borderBottom: "1px solid #1e1e2e", background: "#0d0d1a"
            }}>
              <span style={{ fontSize: 12, color: "#64748b" }}>Масштаб:</span>
              <button onClick={() => setZoom(z => Math.max(0.25, z - 0.25))} style={btnStyle("#1e1e2e")}>
                <ZoomOut size={14} />
              </button>
              <span style={{ fontSize: 12, color: "#9ca3af", minWidth: 40, textAlign: "center" }}>
                {Math.round(zoom * 100)}%
              </span>
              <button onClick={() => setZoom(z => Math.min(4, z + 0.25))} style={btnStyle("#1e1e2e")}>
                <ZoomIn size={14} />
              </button>
              <span style={{ fontSize: 12, color: "#4b5563", marginLeft: "auto" }}>
                {tracks.length} доріжок
              </span>
            </div>

            {/* Timeline */}
            <div style={{ flex: 1, overflow: "auto" }}>
              {!tracks.length ? (
                <div style={{ textAlign: "center", padding: 60, color: "#374151" }}>
                  <Layers size={40} style={{ margin: "0 auto 12px" }} />
                  <p>Додайте доріжки з панелі Відео</p>
                </div>
              ) : (
                <div>
                  {/* Time ruler */}
                  <div style={{
                    marginLeft: 180, overflow: "hidden",
                    borderBottom: "1px solid #1e1e2e"
                  }}>
                    <div style={{ width: timelineWidth, height: 24, position: "relative", background: "#0d0d1a" }}>
                      {Array.from({ length: Math.ceil(totalDuration) + 1 }, (_, i) => (
                        <div key={i} style={{
                          position: "absolute", left: i * PIXELS_PER_SEC,
                          height: "100%", borderLeft: "1px solid #1e1e2e",
                          paddingLeft: 3, color: "#4b5563", fontSize: 10,
                          display: "flex", alignItems: "center"
                        }}>
                          {formatTime(i)}
                        </div>
                      ))}
                      {/* Playhead on ruler */}
                      <div style={{
                        position: "absolute", left: currentTime * PIXELS_PER_SEC,
                        top: 0, width: 1, height: "100%", background: "#a78bfa",
                        pointerEvents: "none"
                      }} />
                    </div>
                  </div>

                  {/* Tracks */}
                  {tracks.map((track, idx) => (
                    <TrackRow
                      key={track.id}
                      track={track}
                      isSelected={selectedTrack === track.id}
                      pixelsPerSec={PIXELS_PER_SEC}
                      timelineWidth={timelineWidth}
                      currentTime={currentTime}
                      onSelect={() => setSelectedTrack(track.id === selectedTrack ? null : track.id)}
                      onUpdate={(updates) => setTracks(t => t.map(tr => tr.id === track.id ? { ...tr, ...updates } : tr))}
                      onRemove={() => setTracks(t => t.filter(tr => tr.id !== track.id))}
                      onProcess={(prompt) => processTrackWithPrompt(track.id, prompt)}
                      onApplyEffect={(effects) => applyEffectDirect(track.id, effects)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* EFFECTS PANEL */}
        {activePanel === "effects" && (
          <EffectsPanel
            tracks={tracks}
            selectedTrackId={selectedTrack}
            onSelectTrack={setSelectedTrack}
            onApplyEffect={applyEffectDirect}
            onProcessPrompt={processTrackWithPrompt}
            effectsList={EFFECTS_LIST}
          />
        )}
      </div>

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&display=swap');
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 6px; height: 6px; }
        ::-webkit-scrollbar-track { background: #0a0a0f; }
        ::-webkit-scrollbar-thumb { background: #2d2d3e; border-radius: 3px; }
        @keyframes slideIn { from { transform: translateX(20px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .spin { animation: spin 1s linear infinite; }
        input[type=range] { accent-color: #7c3aed; }
        input[type=number] { -moz-appearance: textfield; }
        input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; }
      `}</style>
    </div>
  )
}

// ── VideoCard ──────────────────────────────────────────────────────────────────
function VideoCard({ video, onSeparate, onAddToTimeline, onRemove, onPromptChange, onProcessWithPrompt }) {
  const [expanded, setExpanded] = useState(true)

  return (
    <div style={{
      background: "#0d0d1a", border: "1px solid #1e1e2e",
      borderRadius: 10, overflow: "hidden"
    }}>
      {/* Header */}
      <div style={{
        display: "flex", alignItems: "center", gap: 10,
        padding: "10px 14px", cursor: "pointer"
      }} onClick={() => setExpanded(e => !e)}>
        <div style={{
          width: 36, height: 36, borderRadius: 6,
          background: video.type === "audio" ? "linear-gradient(135deg,#1d4ed8,#3b82f6)" : "linear-gradient(135deg,#7c3aed,#a855f7)",
          display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0
        }}>
          {video.type === "audio" ? <Music size={16} /> : "🎬"}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: "600", truncate: true, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {video.name}
          </div>
          <div style={{ fontSize: 11, color: "#64748b" }}>
            {video.duration ? `${video.duration.toFixed(1)}с` : ""} · {statusLabel(video.status)}
          </div>
        </div>
        <StatusBadge status={video.status} />
        <button onClick={e => { e.stopPropagation(); onRemove() }}
          style={{ ...btnStyle("#1e1e2e"), padding: 4 }}>
          <X size={12} />
        </button>
        {expanded ? <ChevronUp size={14} color="#64748b" /> : <ChevronDown size={14} color="#64748b" />}
      </div>

      {expanded && (
        <div style={{ padding: "0 14px 14px" }}>
          {/* Waveform preview */}
          {video.peaks?.length > 0 && (
            <WaveformPreview peaks={video.peaks} color="#7c3aed" height={40} />
          )}

          {/* Prompt input */}
          <div style={{ display: "flex", gap: 8, margin: "10px 0" }}>
            <input
              value={video.prompt}
              onChange={e => onPromptChange(e.target.value)}
              placeholder="Промт: 'додай reverb', 'pitch up', 'autotune major'..."
              style={{
                flex: 1, background: "#1e1e2e", border: "1px solid #2d2d3e",
                color: "#e2e8f0", borderRadius: 6, padding: "7px 10px",
                fontSize: 12, outline: "none"
              }}
            />
            {video.prompt && (
              <button onClick={onProcessWithPrompt} style={{ ...btnStyle("#7c3aed"), padding: "6px 10px" }}>
                <Wand2 size={14} />
              </button>
            )}
          </div>

          {/* Action buttons */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {video.status === "ready" && (
              <>
                <button onClick={() => onAddToTimeline("full")} style={actionBtn("#1e293b", "#60a5fa")}>
                  <Plus size={12} /> Повний трек
                </button>
                <button onClick={onSeparate} style={actionBtn("#1e293b", "#a78bfa")}>
                  <Scissors size={12} /> Розбити на стеми
                </button>
              </>
            )}
            {video.status === "separating" && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#a78bfa", fontSize: 12 }}>
                <Loader size={12} className="spin" /> Розбиваю на стеми...
              </div>
            )}
            {video.status === "separated" && Object.keys(video.stems).map(stem => (
              <button key={stem} onClick={() => onAddToTimeline(stem)}
                style={actionBtn("#1e293b", STEM_COLORS[stem] || "#60a5fa")}>
                <Plus size={12} />
                {STEM_LABELS[stem] || stem}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ── TrackRow ───────────────────────────────────────────────────────────────────
function TrackRow({ track, isSelected, pixelsPerSec, timelineWidth, currentTime, onSelect, onUpdate, onRemove, onProcess, onApplyEffect }) {
  const [showPrompt, setShowPrompt] = useState(false)
  const [promptVal, setPromptVal] = useState("")
  const [dragging, setDragging] = useState(false)
  const [dragStart, setDragStart] = useState(0)
  const [startTimeAtDrag, setStartTimeAtDrag] = useState(0)

  const handleMouseDown = useCallback((e) => {
    setDragging(true)
    setDragStart(e.clientX)
    setStartTimeAtDrag(track.startTime)
  }, [track.startTime])

  const handleMouseMove = useCallback((e) => {
    if (!dragging) return
    const dx = e.clientX - dragStart
    const newStart = Math.max(0, startTimeAtDrag + dx / pixelsPerSec)
    onUpdate({ startTime: newStart })
  }, [dragging, dragStart, startTimeAtDrag, pixelsPerSec, onUpdate])

  const handleMouseUp = useCallback(() => setDragging(false), [])

  useEffect(() => {
    if (dragging) {
      window.addEventListener("mousemove", handleMouseMove)
      window.addEventListener("mouseup", handleMouseUp)
      return () => {
        window.removeEventListener("mousemove", handleMouseMove)
        window.removeEventListener("mouseup", handleMouseUp)
      }
    }
  }, [dragging, handleMouseMove, handleMouseUp])

  const trackWidth = Math.max(track.duration * pixelsPerSec, 80)

  return (
    <div style={{
      display: "flex",
      borderBottom: "1px solid #1e1e2e",
      background: isSelected ? "rgba(124,58,237,0.05)" : "transparent",
      minHeight: 64
    }}>
      {/* Track controls */}
      <div style={{
        width: 180, flexShrink: 0, padding: "8px 10px",
        borderRight: "1px solid #1e1e2e", display: "flex", flexDirection: "column", gap: 6
      }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 6, cursor: "pointer"
        }} onClick={onSelect}>
          <div style={{
            width: 8, height: 8, borderRadius: "50%",
            background: track.color, flexShrink: 0
          }} />
          <span style={{
            fontSize: 11, overflow: "hidden", textOverflow: "ellipsis",
            whiteSpace: "nowrap", flex: 1,
            color: isSelected ? "#a78bfa" : "#9ca3af"
          }}>
            {track.name}
          </span>
        </div>
        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <button
            onClick={() => onUpdate({ muted: !track.muted })}
            style={btnStyle(track.muted ? "#7f1d1d" : "#1e1e2e", track.muted, 4)}>
            {track.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
          </button>
          <button
            onClick={() => onUpdate({ solo: !track.solo })}
            style={{ ...btnStyle(track.solo ? "#713f12" : "#1e1e2e", track.solo, 4), fontSize: 10, padding: "3px 5px" }}>
            S
          </button>
          <input type="range" min={0} max={1} step={0.05} value={track.volume}
            onChange={e => onUpdate({ volume: Number(e.target.value) })}
            style={{ flex: 1, height: 4 }}
          />
          <button onClick={() => setShowPrompt(s => !s)} style={btnStyle("#1e1e2e", showPrompt, 4)}>
            <Wand2 size={11} />
          </button>
          <button onClick={onRemove} style={btnStyle("#1e1e2e", false, 4)}>
            <X size={11} />
          </button>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            onClick={() => onUpdate({ loop: !track.loop })}
            style={{ ...btnStyle(track.loop ? "#1e3a3e" : "#1e1e2e", track.loop, 4), fontSize: 9, padding: "2px 5px" }}>
            <RefreshCw size={9} /> {track.loop ? "LOOP" : "loop"}
          </button>
          {track.processing && (
            <div style={{ display: "flex", alignItems: "center", gap: 3, color: "#a78bfa", fontSize: 10 }}>
              <Loader size={10} className="spin" />
            </div>
          )}
        </div>
        {showPrompt && (
          <div style={{ display: "flex", gap: 4 }}>
            <input
              value={promptVal}
              onChange={e => setPromptVal(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { onProcess(promptVal); setShowPrompt(false); setPromptVal("") } }}
              placeholder="ефект..."
              style={{
                flex: 1, background: "#1e1e2e", border: "1px solid #2d2d3e",
                color: "#e2e8f0", borderRadius: 4, padding: "4px 6px",
                fontSize: 10, outline: "none"
              }}
            />
            <button onClick={() => { onProcess(promptVal); setShowPrompt(false); setPromptVal("") }}
              style={btnStyle("#7c3aed", false, 4)}>
              <Send size={10} />
            </button>
          </div>
        )}
      </div>

      {/* Waveform area */}
      <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
        <div style={{ width: timelineWidth, height: "100%", position: "relative" }}>
          {/* Grid lines */}
          {Array.from({ length: Math.ceil(timelineWidth / pixelsPerSec) }, (_, i) => (
            <div key={i} style={{
              position: "absolute", left: i * pixelsPerSec, top: 0,
              width: 1, height: "100%", background: "#1e1e2e"
            }} />
          ))}

          {/* Track block */}
          <div
            onMouseDown={handleMouseDown}
            style={{
              position: "absolute",
              left: track.startTime * pixelsPerSec,
              top: 6, bottom: 6,
              width: trackWidth,
              background: `${track.color}22`,
              border: `1px solid ${isSelected ? track.color : track.color + "66"}`,
              borderRadius: 4,
              cursor: dragging ? "grabbing" : "grab",
              overflow: "hidden",
              userSelect: "none",
            }}>
            {/* Waveform */}
            <WaveformPreview peaks={track.peaks} color={track.color} height="100%" />
            {/* Label */}
            <div style={{
              position: "absolute", top: 3, left: 6,
              fontSize: 10, color: track.color, whiteSpace: "nowrap",
              overflow: "hidden", textOverflow: "ellipsis",
              maxWidth: "90%", pointerEvents: "none"
            }}>
              {track.name}
            </div>
          </div>

          {/* Playhead */}
          <div style={{
            position: "absolute", left: currentTime * pixelsPerSec,
            top: 0, width: 1, height: "100%",
            background: "#a78bfa", pointerEvents: "none"
          }} />
        </div>
      </div>
    </div>
  )
}

// ── EffectsPanel ───────────────────────────────────────────────────────────────
function EffectsPanel({ tracks, selectedTrackId, onSelectTrack, onApplyEffect, onProcessPrompt, effectsList }) {
  const [selectedEffect, setSelectedEffect] = useState(null)
  const [effectParams, setEffectParams] = useState({})
  const [promptVal, setPromptVal] = useState("")
  const categories = [...new Set(effectsList.map(e => e.category))]

  const selectedTrack = tracks.find(t => t.id === selectedTrackId)

  return (
    <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
      {/* Track selector */}
      <div style={{
        width: 200, borderRight: "1px solid #1e1e2e",
        padding: 12, overflowY: "auto"
      }}>
        <p style={{ fontSize: 11, color: "#64748b", margin: "0 0 8px" }}>ДОРІЖКА</p>
        {!tracks.length && <p style={{ fontSize: 12, color: "#374151" }}>Немає доріжок</p>}
        {tracks.map(t => (
          <div key={t.id}
            onClick={() => onSelectTrack(t.id)}
            style={{
              padding: "8px 10px", borderRadius: 6, cursor: "pointer", marginBottom: 4,
              background: selectedTrackId === t.id ? "rgba(124,58,237,0.2)" : "rgba(255,255,255,0.03)",
              border: `1px solid ${selectedTrackId === t.id ? "#7c3aed" : "#1e1e2e"}`,
              fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
            }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <div style={{ width: 6, height: 6, borderRadius: "50%", background: t.color, flexShrink: 0 }} />
              {t.name}
            </div>
          </div>
        ))}
      </div>

      {/* Effects grid */}
      <div style={{ flex: 1, padding: 16, overflowY: "auto" }}>
        {/* Prompt quick-apply */}
        {selectedTrack && (
          <div style={{
            background: "#0d0d1a", border: "1px solid #2d2d3e",
            borderRadius: 8, padding: 12, marginBottom: 16
          }}>
            <p style={{ fontSize: 11, color: "#64748b", margin: "0 0 8px" }}>
              🤖 ПРОМТ ДЛЯ ДОРІЖКИ: {selectedTrack.name}
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                value={promptVal}
                onChange={e => setPromptVal(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && promptVal) onProcessPrompt(selectedTrackId, promptVal) }}
                placeholder="reverb + pitch up + autotune major..."
                style={{
                  flex: 1, background: "#1e1e2e", border: "1px solid #2d2d3e",
                  color: "#e2e8f0", borderRadius: 6, padding: "8px 12px",
                  fontSize: 13, outline: "none"
                }}
              />
              <button
                onClick={() => promptVal && onProcessPrompt(selectedTrackId, promptVal)}
                style={{ ...btnStyle("#7c3aed"), padding: "8px 14px" }}>
                <Wand2 size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Effects by category */}
        {categories.map(cat => (
          <div key={cat} style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 11, color: "#64748b", margin: "0 0 8px", textTransform: "uppercase", letterSpacing: "0.1em" }}>
              {cat}
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {effectsList.filter(e => e.category === cat).map(eff => (
                <button
                  key={eff.id}
                  disabled={!selectedTrack}
                  onClick={() => {
                    if (!selectedTrack) return
                    setSelectedEffect(eff.id)
                    setEffectParams(eff.params)
                  }}
                  style={{
                    padding: "8px 14px", border: `1px solid ${selectedEffect === eff.id ? "#7c3aed" : "#2d2d3e"}`,
                    borderRadius: 8, background: selectedEffect === eff.id ? "rgba(124,58,237,0.2)" : "#0d0d1a",
                    color: selectedEffect === eff.id ? "#a78bfa" : "#9ca3af",
                    cursor: selectedTrack ? "pointer" : "not-allowed",
                    fontSize: 12, display: "flex", alignItems: "center", gap: 6,
                    opacity: selectedTrack ? 1 : 0.4,
                    transition: "all 0.15s"
                  }}>
                  <span>{eff.icon}</span>
                  {eff.label}
                </button>
              ))}
            </div>
          </div>
        ))}

        {/* Param editor */}
        {selectedEffect && selectedTrack && (
          <div style={{
            background: "#0d0d1a", border: "1px solid #7c3aed44",
            borderRadius: 8, padding: 16, marginTop: 8
          }}>
            <p style={{ fontSize: 12, color: "#a78bfa", margin: "0 0 12px" }}>
              {effectsList.find(e => e.id === selectedEffect)?.icon} Налаштування: {effectsList.find(e => e.id === selectedEffect)?.label}
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
              {Object.entries(effectParams).map(([key, val]) => (
                <div key={key} style={{ minWidth: 140 }}>
                  <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 4 }}>
                    {key}: {typeof val === "number" ? val.toFixed(2) : val}
                  </label>
                  {typeof val === "number" ? (
                    <input
                      type="range"
                      min={getParamMin(selectedEffect, key)}
                      max={getParamMax(selectedEffect, key)}
                      step={getParamStep(selectedEffect, key)}
                      value={val}
                      onChange={e => setEffectParams(p => ({ ...p, [key]: Number(e.target.value) }))}
                      style={{ width: "100%" }}
                    />
                  ) : (
                    <select value={val}
                      onChange={e => setEffectParams(p => ({ ...p, [key]: e.target.value }))}
                      style={{
                        background: "#1e1e2e", border: "1px solid #2d2d3e",
                        color: "#e2e8f0", borderRadius: 4, padding: "3px 6px", fontSize: 12, width: "100%"
                      }}>
                      {key === "scale" && ["major","minor","pentatonic","blues","chromatic"].map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
            <button
              onClick={() => {
                onApplyEffect(selectedTrackId, [{ type: selectedEffect, params: effectParams }])
                setSelectedEffect(null)
              }}
              style={{ ...btnStyle("#7c3aed"), padding: "8px 16px", display: "flex", alignItems: "center", gap: 6 }}>
              <Play size={13} /> Застосувати
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── WaveformPreview ────────────────────────────────────────────────────────────
function WaveformPreview({ peaks, color, height = 48 }) {
  if (!peaks?.length) return null
  const h = typeof height === "string" ? 48 : height
  return (
    <svg width="100%" height={h} preserveAspectRatio="none" style={{ display: "block" }}>
      {peaks.map((p, i) => {
        const x = (i / peaks.length) * 100
        const barH = Math.max(p * h * 0.85, 1)
        return (
          <rect key={i}
            x={`${x}%`} y={(h - barH) / 2}
            width={`${100 / peaks.length * 0.8}%`} height={barH}
            fill={color} opacity={0.7} rx={1}
          />
        )
      })}
    </svg>
  )
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function formatTime(s) {
  if (!s || isNaN(s)) return "0:00"
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, "0")}`
}

function statusLabel(s) {
  const map = {
    uploading: "Завантаження...",
    ready: "Готово",
    separating: "Розбиваю стеми...",
    separated: "Стеми готові",
    error: "Помилка"
  }
  return map[s] || s
}

function StatusBadge({ status }) {
  const colors = {
    uploading: "#1d4ed8",
    ready: "#15803d",
    separating: "#7c3aed",
    separated: "#0e7490",
    error: "#b91c1c"
  }
  return (
    <span style={{
      padding: "2px 8px", borderRadius: 999, fontSize: 10, fontWeight: "600",
      background: (colors[status] || "#374151") + "33",
      color: colors[status] || "#9ca3af",
      border: `1px solid ${(colors[status] || "#374151")}44`
    }}>
      {statusLabel(status)}
    </span>
  )
}

function btnStyle(bg, active = false, radius = 6) {
  return {
    background: active ? bg : bg,
    border: `1px solid ${active ? bg + "88" : "#2d2d3e"}`,
    color: active ? "#fff" : "#9ca3af",
    borderRadius: radius,
    padding: "5px 8px",
    cursor: "pointer",
    display: "flex", alignItems: "center", justifyContent: "center",
    transition: "all 0.15s",
    flexShrink: 0
  }
}

function actionBtn(bg, color) {
  return {
    padding: "6px 12px", borderRadius: 6, border: `1px solid ${color}44`,
    background: bg, color, cursor: "pointer", fontSize: 12,
    display: "flex", alignItems: "center", gap: 4, transition: "all 0.15s"
  }
}

function getParamMin(effect, key) {
  const mins = {
    semitones: -24, rate: 0.1, cutoff: 20, drive: 1, bits: 4,
    wet: 0, room: 0, decay: 0.1, feedback: 0, delay_ms: 10,
    depth: 0, bands: 4, threshold: -60, ratio: 1, makeup: -12,
    low: -12, mid: -12, high: -12, strength: 0, duration: 0.1,
    chunk_ms: 10, repeats: 1, max_delay: 0.0001, noise: 0, crackle: 0,
    carrier: 50, freq: 20
  }
  return mins[key] ?? 0
}

function getParamMax(effect, key) {
  const maxs = {
    semitones: 24, rate: 4, cutoff: 20000, drive: 20, bits: 16,
    wet: 1, room: 1, decay: 10, feedback: 0.9, delay_ms: 2000,
    depth: 0.01, bands: 32, threshold: 0, ratio: 20, makeup: 24,
    low: 12, mid: 12, high: 12, strength: 1, duration: 5,
    chunk_ms: 500, repeats: 8, max_delay: 0.05, noise: 0.1, crackle: 0.01,
    carrier: 1000, freq: 500
  }
  return maxs[key] ?? 1
}

function getParamStep(effect, key) {
  if (["semitones", "bits", "repeats", "bands"].includes(key)) return 1
  if (["cutoff", "delay_ms", "carrier", "freq"].includes(key)) return 10
  return 0.01
}
