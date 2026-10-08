package dev.kineticron.kinesync.androidauto

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.support.v4.media.MediaBrowserCompat.MediaItem
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.media.MediaBrowserServiceCompat

/**
 * KineSync's Android Auto surface. Android Auto discovers it as a media app and
 * shows:
 *  - the now-playing card: track title, artist, album art, and the current
 *    lyric line (plus its translation) as the subtitle;
 *  - the browse list: the track, the previous/current/next lyric lines.
 *
 * It never plays audio. Track, timing and lyrics come from KineSync's JS store
 * through [CarLyricsState]; this service only advances the position between
 * snapshots and forwards Android Auto's controls back to KineSync.
 */
class KineSyncLyricsBrowserService : MediaBrowserServiceCompat() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var session: MediaSessionCompat
  private lateinit var artwork: CarArtworkLoader

  private var carClientBound = false
  private var renderedListKey = ""
  private var renderedSessionKey = ""
  private var renderedPlayback: CarPlayback? = null
  private var lastNotifyAtMs = 0L
  private var notifyPending = false

  private val tick = Runnable { render() }
  private val stateListener = CarLyricsState.Listener { render() }
  private val notifyRunnable = Runnable {
    notifyPending = false
    lastNotifyAtMs = SystemClock.elapsedRealtime()
    notifyChildrenChanged(ROOT_ID)
  }

  override fun onCreate() {
    super.onCreate()
    session = MediaSessionCompat(this, "KineSyncLyrics").apply {
      setCallback(TransportCallback())
    }
    sessionToken = session.sessionToken
    artwork = CarArtworkLoader { handler.post { render(forceSession = true) } }
    CarLyricsState.addListener(stateListener)
    render(forceSession = true)
  }

  override fun onDestroy() {
    markCarDisconnected()
    handler.removeCallbacksAndMessages(null)
    CarLyricsState.removeListener(stateListener)
    artwork.shutdown()
    session.isActive = false
    session.release()
    super.onDestroy()
  }

  override fun onUnbind(intent: Intent?): Boolean {
    // Called once every client (Android Auto included) has disconnected.
    markCarDisconnected()
    return super.onUnbind(intent)
  }

  override fun onGetRoot(clientPackageName: String, clientUid: Int, rootHints: Bundle?): BrowserRoot? {
    val isCar = clientPackageName in CAR_CLIENT_PACKAGES
    if (!isCar && clientPackageName != packageName) {
      // Only Android Auto (and KineSync itself) may browse lyrics.
      return null
    }
    if (isCar) {
      carClientBound = true
      session.isActive = true
      CarLyricsState.setCarConnected(true)
      render(forceSession = true, forceList = true)
    }
    val extras = Bundle().apply {
      putBoolean(CONTENT_STYLE_SUPPORTED, true)
      putInt(CONTENT_STYLE_PLAYABLE_HINT, CONTENT_STYLE_LIST_ITEM)
      putInt(CONTENT_STYLE_BROWSABLE_HINT, CONTENT_STYLE_LIST_ITEM)
    }
    return BrowserRoot(ROOT_ID, extras)
  }

  override fun onLoadChildren(parentId: String, result: Result<MutableList<MediaItem>>) {
    result.sendResult(if (parentId == ROOT_ID) buildItems() else mutableListOf())
  }

  private fun markCarDisconnected() {
    if (!carClientBound) return
    carClientBound = false
    handler.removeCallbacks(tick)
    session.isActive = false
    CarLyricsState.setCarConnected(false)
  }

  // --- Rendering -----------------------------------------------------------

  private class CarView(
    val playback: CarPlayback?,
    val lyrics: CarLyrics,
    val cursor: CarLyricsCursor?,
  )

  private fun currentView(): CarView {
    val playback = CarLyricsState.playback
    val track = playback?.track
    val lyrics = CarLyricsState.lyricsFor(track)
    val cursor = if (playback != null && lyrics.timing == CarLyricsTiming.SYNCED) {
      CarLyricsTimeline.cursorFor(lyrics.lines, playback.positionAt(CarLyricsState.now()))
    } else {
      null
    }
    return CarView(playback, lyrics, cursor)
  }

  private fun render(forceSession: Boolean = false, forceList: Boolean = false) {
    handler.removeCallbacks(tick)
    val view = currentView()
    updateSession(view, forceSession)

    val listKey = listOf(
      CarLyricsState.isAppAttached,
      view.playback?.track,
      view.playback?.status,
      view.playback?.source,
      System.identityHashCode(view.lyrics),
      view.cursor,
    ).joinToString("|")
    if (forceList || listKey != renderedListKey) {
      renderedListKey = listKey
      scheduleNotify()
    }

    if (carClientBound && view.playback?.isPlaying == true && view.cursor != null) {
      handler.postDelayed(tick, TICK_MS)
    }
  }

  private fun updateSession(view: CarView, force: Boolean) {
    val playback = view.playback
    val track = playback?.track
    val bitmap = track?.artworkUrl?.let(artwork::bitmapFor)
    val (line, translation) = currentLine(view)
    val sessionKey = listOf(track, line, translation, bitmap != null, CarLyricsState.isAppAttached).joinToString("|")
    if (force || sessionKey != renderedSessionKey) {
      renderedSessionKey = sessionKey
      session.setMetadata(buildMetadata(view, line, translation, bitmap))
    }
    if (force || playback !== renderedPlayback) {
      renderedPlayback = playback
      session.setPlaybackState(buildPlaybackState(playback))
    }
  }

  /** The lyric line Android Auto shows as the now-playing subtitle. */
  private fun currentLine(view: CarView): Pair<String, String> {
    val playback = view.playback ?: return "Open KineSync on your phone" to ""
    val track = playback.track ?: return playback.status.ifBlank { "Play a song in Spotify" } to ""
    val lines = view.lyrics.lines
    return when (view.lyrics.timing) {
      CarLyricsTiming.SYNCED -> {
        val cursor = view.cursor
        if (cursor == null || cursor.interlude) {
          INSTRUMENTAL to ""
        } else {
          val current = lines[cursor.index]
          current.text.ifBlank { INSTRUMENTAL } to current.translation
        }
      }
      CarLyricsTiming.STATIC -> "Unsynced lyrics · ${track.artist}" to ""
      CarLyricsTiming.NONE -> playback.status.ifBlank { track.artist } to ""
    }
  }

  private fun buildMetadata(view: CarView, line: String, translation: String, bitmap: android.graphics.Bitmap?): MediaMetadataCompat {
    val builder = MediaMetadataCompat.Builder()
    val track = view.playback?.track
    if (track == null) {
      builder.putString(MediaMetadataCompat.METADATA_KEY_TITLE, "KineSync")
      builder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, "KineSync")
      builder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, line)
      return builder.build()
    }
    val subtitle = if (translation.isNotBlank()) "$line\n$translation" else line
    builder.putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, track.id)
    builder.putString(MediaMetadataCompat.METADATA_KEY_TITLE, track.title)
    builder.putString(MediaMetadataCompat.METADATA_KEY_ARTIST, track.artist)
    builder.putString(MediaMetadataCompat.METADATA_KEY_ALBUM, track.album)
    builder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, track.title)
    builder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, subtitle)
    builder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_DESCRIPTION, track.artist)
    if (track.durationMs > 0) {
      builder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, track.durationMs)
    }
    if (bitmap != null) {
      builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, bitmap)
      builder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, bitmap)
    }
    return builder.build()
  }

  private fun buildPlaybackState(playback: CarPlayback?): PlaybackStateCompat {
    val track = playback?.track
    val state = when {
      track == null -> PlaybackStateCompat.STATE_NONE
      playback?.isPlaying == true -> PlaybackStateCompat.STATE_PLAYING
      else -> PlaybackStateCompat.STATE_PAUSED
    }
    val actions = if (track == null) {
      0L
    } else {
      PlaybackStateCompat.ACTION_PLAY or
        PlaybackStateCompat.ACTION_PAUSE or
        PlaybackStateCompat.ACTION_PLAY_PAUSE or
        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
        PlaybackStateCompat.ACTION_SEEK_TO or
        PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID
    }
    // PlaybackState carries its own update time, so Android Auto advances the
    // progress bar itself; this only needs to change on play/pause/seek/track.
    val now = SystemClock.elapsedRealtime()
    return PlaybackStateCompat.Builder()
      .setActions(actions)
      .setState(state, playback?.positionAt(now) ?: 0L, if (playback?.isPlaying == true) 1f else 0f, now)
      .build()
  }

  private fun buildItems(): MutableList<MediaItem> {
    val view = currentView()
    val playback = view.playback
    val items = mutableListOf<MediaItem>()
    if (playback == null) {
      items.add(item("status:app", "Open KineSync on your phone", "Lyrics appear here once KineSync is running"))
      return items
    }
    val track = playback.track
    if (track == null) {
      items.add(item("status:idle", "Play a song in Spotify", playback.status.ifBlank { "KineSync is waiting for playback" }))
      return items
    }

    val headerSubtitle = listOf(track.artist, playback.source).filter { it.isNotBlank() }.joinToString(" · ")
    items.add(item("header", track.title, headerSubtitle))

    val lyrics = view.lyrics
    when (lyrics.timing) {
      CarLyricsTiming.NONE -> {
        items.add(item("status:lyrics", playback.status.ifBlank { "Looking for lyrics…" }, null))
      }
      CarLyricsTiming.STATIC -> {
        lyrics.lines.take(STATIC_LINE_LIMIT).forEachIndexed { index, line ->
          items.add(item("static:$index", line.text.ifBlank { INSTRUMENTAL }, line.translation))
        }
      }
      CarLyricsTiming.SYNCED -> {
        val cursor = view.cursor ?: CarLyricsCursor(-1, true)
        val anchor = cursor.index.coerceAtLeast(0)
        val first = (anchor - LINES_BEFORE).coerceAtLeast(0)
        val last = (anchor + LINES_AFTER).coerceAtMost(lyrics.lines.size - 1)
        for (index in first..last) {
          val line = lyrics.lines[index]
          val isCurrent = index == cursor.index && !cursor.interlude
          val prefix = if (isCurrent) CURRENT_PREFIX else OTHER_PREFIX
          items.add(item("line:$index:${line.startMs}", prefix + line.text.ifBlank { INSTRUMENTAL }, line.translation))
        }
      }
    }
    return items
  }

  private fun item(id: String, title: String, subtitle: String?): MediaItem {
    val description = MediaDescriptionCompat.Builder()
      .setMediaId(id)
      .setTitle(title)
      .apply { if (!subtitle.isNullOrBlank()) setSubtitle(subtitle) }
      .build()
    // Playable rows render as plain list entries; tapping a lyric line seeks.
    return MediaItem(description, MediaItem.FLAG_PLAYABLE)
  }

  private fun scheduleNotify() {
    if (notifyPending) return
    val elapsed = SystemClock.elapsedRealtime() - lastNotifyAtMs
    notifyPending = true
    if (elapsed >= NOTIFY_MIN_INTERVAL_MS) {
      handler.post(notifyRunnable)
    } else {
      handler.postDelayed(notifyRunnable, NOTIFY_MIN_INTERVAL_MS - elapsed)
    }
  }

  // --- Controls --------------------------------------------------------------

  private inner class TransportCallback : MediaSessionCompat.Callback() {
    override fun onPlay() {
      CarLyricsState.dispatchTransport("play")
    }

    override fun onPause() {
      CarLyricsState.dispatchTransport("pause")
    }

    override fun onStop() {
      CarLyricsState.dispatchTransport("pause")
    }

    override fun onSkipToNext() {
      CarLyricsState.dispatchTransport("next")
    }

    override fun onSkipToPrevious() {
      CarLyricsState.dispatchTransport("previous")
    }

    override fun onSeekTo(pos: Long) {
      CarLyricsState.dispatchTransport("seek", pos.coerceAtLeast(0L))
    }

    override fun onPlayFromMediaId(mediaId: String?, extras: Bundle?) {
      // Lyric rows are "line:<index>:<startMs>"; tapping one seeks to that line.
      val parts = mediaId?.split(':') ?: return
      if (parts.size != 3 || parts[0] != "line") return
      val startMs = parts[2].toLongOrNull() ?: return
      CarLyricsState.dispatchTransport("seek", startMs)
    }
  }

  private companion object {
    const val ROOT_ID = "kinesync-lyrics"
    const val TICK_MS = 200L
    const val NOTIFY_MIN_INTERVAL_MS = 500L
    const val LINES_BEFORE = 1
    const val LINES_AFTER = 2
    const val STATIC_LINE_LIMIT = 12
    const val INSTRUMENTAL = "♪"
    const val CURRENT_PREFIX = "▶  "
    const val OTHER_PREFIX = "     "

    // Android Auto content-style hints (androidx.media.utils.MediaConstants).
    const val CONTENT_STYLE_SUPPORTED = "android.media.browse.CONTENT_STYLE_SUPPORTED"
    const val CONTENT_STYLE_PLAYABLE_HINT = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT"
    const val CONTENT_STYLE_BROWSABLE_HINT = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT"
    const val CONTENT_STYLE_LIST_ITEM = 1

    val CAR_CLIENT_PACKAGES = setOf(
      // Android Auto (phone projection and the Desktop Head Unit).
      "com.google.android.projection.gearhead",
      // Android Automotive OS media center.
      "com.android.car.media",
    )
  }
}
