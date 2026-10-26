package dev.kineticron.kinesync.floatinglyrics

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Canvas
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.common.LifecycleState
import com.facebook.react.interfaces.fabric.ReactSurface
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Floating lyrics over other apps: a draggable bubble that opens a rounded
 * card with KineSync's own lyrics renderer (a React Native surface running
 * the `KineSyncFloatingLyrics` component), a button to tuck the card back
 * into the bubble, and a close target at the bottom to drag the bubble onto.
 *
 * Nothing is shown while KineSync itself is on screen. The card is the only
 * part that costs anything: its React surface exists only while it is open,
 * and only then is React Native kept running with KineSync in the background.
 * The bubble alone is a plain image.
 */
class FloatingLyricsService : Service() {
  companion object {
    const val COMPONENT = "KineSyncFloatingLyrics"
    private const val TAG = "KineSyncFloatingLyrics"
    private const val CHANNEL_ID = "kinesync_floating_lyrics"
    private const val NOTIFICATION_ID = 0x4b53
    private const val PREFS = "kinesync_floating_lyrics"
    private const val DEFAULT_FONT_SCALE = 0.62f
    private const val MIN_FONT_SCALE = 0.4f
    private const val MAX_FONT_SCALE = 1.1f
    private const val FONT_STEP = 0.06f

    @Volatile var instance: FloatingLyricsService? = null
      private set

    /** The module forwards these to JS: mode is "hidden", "bubble" or "card". */
    var listener: ((Bundle) -> Unit)? = null

    fun canDraw(context: Context) = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context)

    fun start(context: Context) {
      val intent = Intent(context, FloatingLyricsService::class.java)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, FloatingLyricsService::class.java))
    }
  }

  private enum class Mode { HIDDEN, BUBBLE, CARD }

  private lateinit var windowManager: WindowManager
  private lateinit var prefs: SharedPreferences
  private var mode = Mode.HIDDEN
  // The service is started from KineSync's own screen, so the app starts out visible.
  private var startedActivities = 1
  private val appVisible get() = startedActivities > 0
  // Dragged onto the close target: stay away until KineSync is opened again.
  private var dismissed = false
  private var wantCard = false
  // Playback controls along the bottom of the card (drawn by the React card).
  private var controls = false
  // The card's lyrics text size, changed with the A− and A+ buttons on the top bar.
  private var fontScale = DEFAULT_FONT_SCALE
  private var controlsToggle: ControlsIcon? = null

  private var bubble: View? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var dismissTarget: View? = null
  private var card: View? = null
  private var cardParams: WindowManager.LayoutParams? = null
  private var cardBody: FrameLayout? = null
  private var surface: ReactSurface? = null
  private var resumedHost = false
  private var snapAnimator: ValueAnimator? = null

  private val density get() = resources.displayMetrics.density
  private fun dp(value: Float) = (value * density).roundToInt()
  private val screenWidth get() = resources.displayMetrics.widthPixels
  private val screenHeight get() = resources.displayMetrics.heightPixels

  private val lifecycle = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityStarted(activity: Activity) {
      startedActivities += 1
      if (startedActivities == 1) onAppVisibilityChanged()
    }

    override fun onActivityStopped(activity: Activity) {
      startedActivities = max(0, startedActivities - 1)
      if (startedActivities == 0) onAppVisibilityChanged()
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    wantCard = prefs.getBoolean("card", false)
    controls = prefs.getBoolean("controls", false)
    fontScale = prefs.getFloat("fontScale", DEFAULT_FONT_SCALE).coerceIn(MIN_FONT_SCALE, MAX_FONT_SCALE)
    application.registerActivityLifecycleCallbacks(lifecycle)
    goForeground()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    goForeground()
    // Not sticky: without KineSync's process and JS there is nothing to show.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    application.unregisterActivityLifecycleCallbacks(lifecycle)
    setMode(Mode.HIDDEN)
    instance = null
    super.onDestroy()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    // Keep the windows on screen after a rotation.
    bubbleParams?.let { params ->
      params.x = if (params.x > 0) screenWidth - dp(56f) else 0
      params.y = params.y.coerceIn(0, max(0, screenHeight - dp(56f)))
      bubble?.let { safeUpdate(it, params) }
    }
    cardParams?.let { params ->
      params.width = cardWidth()
      params.y = params.y.coerceIn(0, max(0, screenHeight - params.height))
      card?.let { safeUpdate(it, params) }
    }
  }

  fun state(): Bundle = Bundle().apply {
    putString("mode", mode.name.lowercase())
    putBoolean("appVisible", appVisible)
    putBoolean("controls", controls)
    putDouble("fontScale", fontScale.toDouble())
  }

  private fun goForeground() {
    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Floating lyrics", NotificationManager.IMPORTANCE_MIN).apply {
          description = "Shown while floating lyrics are turned on"
          setShowBadge(false)
        },
      )
    }
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val open = launch?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID) else @Suppress("DEPRECATION") Notification.Builder(this)
    val notification = builder
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Floating lyrics are on")
      .setContentText("Leave KineSync to see them. Turn them off in KineSync's settings.")
      .setOngoing(true)
      .setContentIntent(open)
      .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun onAppVisibilityChanged() {
    if (appVisible) {
      // KineSync is on screen: it shows the lyrics itself.
      dismissed = false
      resumedHost = false
      setMode(Mode.HIDDEN)
    } else if (!dismissed && canDraw(this)) {
      setMode(if (wantCard) Mode.CARD else Mode.BUBBLE)
    } else {
      emit()
    }
  }

  private fun setMode(next: Mode) {
    if (next == Mode.CARD) showCard() else hideCard()
    if (next == Mode.BUBBLE) showBubble() else hideBubble()
    mode = next
    emit()
  }

  private fun emit() {
    try {
      listener?.invoke(state())
    } catch (error: Exception) {
      Log.w(TAG, "Could not report floating lyrics state", error)
    }
  }

  private fun overlayParams(width: Int, height: Int) = WindowManager.LayoutParams(
    width,
    height,
    if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
      WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
    PixelFormat.TRANSLUCENT,
  ).apply { gravity = Gravity.TOP or Gravity.START }

  private fun safeAdd(view: View, params: WindowManager.LayoutParams): Boolean = try {
    windowManager.addView(view, params)
    true
  } catch (error: Exception) {
    // Permission withdrawn in system settings, for example.
    Log.w(TAG, "Could not show the floating lyrics window", error)
    false
  }

  private fun safeRemove(view: View?) {
    if (view == null) return
    try {
      windowManager.removeViewImmediate(view)
    } catch (_: Exception) {
    }
  }

  private fun safeUpdate(view: View, params: WindowManager.LayoutParams) {
    try {
      windowManager.updateViewLayout(view, params)
    } catch (_: Exception) {
    }
  }

  // ---- Bubble ----

  @SuppressLint("ClickableViewAccessibility")
  private fun showBubble() {
    if (bubble != null) return
    val size = dp(56f)
    val view = FrameLayout(this).apply {
      background = GradientDrawable().apply {
        setShape(GradientDrawable.OVAL)
        setColor(Color.parseColor("#F2181818"))
        setStroke(dp(1f), Color.parseColor("#33FFFFFF"))
      }
      elevation = dp(6f).toFloat()
      contentDescription = "Floating lyrics. Tap to open, drag to the bottom to close."
      addView(
        ImageView(context).apply {
          setImageDrawable(packageManager.getApplicationIcon(packageName))
          clipToOutline = true
          outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) = outline.setOval(0, 0, view.width, view.height)
          }
        },
        FrameLayout.LayoutParams(dp(40f), dp(40f), Gravity.CENTER),
      )
    }
    val params = overlayParams(size, size).apply {
      x = if (prefs.getBoolean("bubbleLeft", false)) 0 else screenWidth - size
      y = prefs.getInt("bubbleY", screenHeight / 3).coerceIn(0, max(0, screenHeight - size))
    }
    view.setOnTouchListener(BubbleTouch(view, params))
    // Added first (and hidden) so the bubble is drawn above it while dragging.
    addDismissTarget()
    if (safeAdd(view, params)) {
      bubble = view
      bubbleParams = params
    }
  }

  private fun hideBubble() {
    snapAnimator?.cancel()
    safeRemove(dismissTarget)
    dismissTarget = null
    safeRemove(bubble)
    bubble = null
    bubbleParams = null
  }

  private inner class BubbleTouch(private val view: View, private val params: WindowManager.LayoutParams) : View.OnTouchListener {
    private val slop = ViewConfiguration.get(this@FloatingLyricsService).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var startX = 0
    private var startY = 0
    private var dragging = false

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouch(v: View, event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          snapAnimator?.cancel()
          downX = event.rawX
          downY = event.rawY
          startX = params.x
          startY = params.y
          dragging = false
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (!dragging && hypot(dx, dy) > slop) {
            dragging = true
            showDismissTarget()
          }
          if (dragging) {
            params.x = (startX + dx).roundToInt().coerceIn(0, max(0, screenWidth - view.width))
            params.y = (startY + dy).roundToInt().coerceIn(0, max(0, screenHeight - view.height))
            safeUpdate(view, params)
            highlightDismissTarget(overDismissTarget(params, view))
          }
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          if (!dragging) {
            if (event.actionMasked == MotionEvent.ACTION_UP) openCard()
          } else if (overDismissTarget(params, view)) {
            dismiss()
          } else {
            hideDismissTarget()
            snapToEdge(view, params)
          }
          dragging = false
        }
      }
      return true
    }
  }

  private fun snapToEdge(view: View, params: WindowManager.LayoutParams) {
    val left = params.x + view.width / 2 < screenWidth / 2
    val target = if (left) 0 else screenWidth - view.width
    prefs.edit().putBoolean("bubbleLeft", left).putInt("bubbleY", params.y).apply()
    snapAnimator = ValueAnimator.ofInt(params.x, target).apply {
      duration = 220
      interpolator = DecelerateInterpolator()
      addUpdateListener {
        params.x = it.animatedValue as Int
        if (bubble === view) safeUpdate(view, params)
      }
      start()
    }
  }

  // ---- Close target ----

  private fun addDismissTarget() {
    if (dismissTarget != null) return
    val size = dp(64f)
    val view = TextView(this).apply {
      text = "✕"
      textSize = 22f
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      background = GradientDrawable().apply {
        setShape(GradientDrawable.OVAL)
        setColor(Color.parseColor("#B3000000"))
        setStroke(dp(1.5f), Color.parseColor("#66FFFFFF"))
      }
      visibility = View.GONE
    }
    val params = overlayParams(size, size).apply {
      flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
      x = (screenWidth - size) / 2
      y = screenHeight - size - dp(72f)
    }
    if (safeAdd(view, params)) dismissTarget = view
  }

  private fun showDismissTarget() {
    dismissTarget?.visibility = View.VISIBLE
  }

  private fun hideDismissTarget() {
    dismissTarget?.apply {
      animate().cancel()
      scaleX = 1f
      scaleY = 1f
      visibility = View.GONE
    }
  }

  private fun dismissCenter() = Pair(screenWidth / 2f, screenHeight - dp(72f) - dp(32f).toFloat())

  private fun overDismissTarget(params: WindowManager.LayoutParams, view: View): Boolean {
    if (dismissTarget?.visibility != View.VISIBLE) return false
    val (cx, cy) = dismissCenter()
    return hypot(params.x + view.width / 2f - cx, params.y + view.height / 2f - cy) < dp(72f)
  }

  private fun highlightDismissTarget(over: Boolean) {
    dismissTarget?.animate()?.scaleX(if (over) 1.25f else 1f)?.scaleY(if (over) 1.25f else 1f)?.setDuration(120)?.start()
  }

  private fun dismiss() {
    dismissed = true
    setMode(Mode.HIDDEN)
  }

  // ---- Card ----

  private fun cardWidth() = min(screenWidth - dp(24f), dp(440f))

  private fun openCard() {
    wantCard = true
    prefs.edit().putBoolean("card", true).apply()
    setMode(Mode.CARD)
  }

  private fun collapseCard() {
    wantCard = false
    prefs.edit().putBoolean("card", false).apply()
    setMode(Mode.BUBBLE)
  }

  private fun headerButton(label: String, description: String, onTap: () -> Unit) = TextView(this).apply {
    text = label
    textSize = 15f
    gravity = Gravity.CENTER
    setTextColor(Color.parseColor("#D9FFFFFF"))
    contentDescription = description
    setOnClickListener { onTap() }
  }

  @SuppressLint("ClickableViewAccessibility")
  private fun showCard() {
    if (card != null) return
    val radius = dp(22f).toFloat()
    val header = FrameLayout(this).apply {
      addView(
        View(context).apply {
          background = GradientDrawable().apply {
            setCornerRadius(dp(2f).toFloat())
            setColor(Color.parseColor("#59FFFFFF"))
          }
        },
        FrameLayout.LayoutParams(dp(36f), dp(4f), Gravity.CENTER),
      )
      addView(
        ControlsIcon(context).also { icon ->
          icon.on = controls
          icon.contentDescription = "Playback controls"
          icon.setOnClickListener { toggleControls() }
          controlsToggle = icon
        },
        FrameLayout.LayoutParams(dp(44f), ViewGroup.LayoutParams.MATCH_PARENT, Gravity.START),
      )
      addView(
        LinearLayout(context).apply {
          orientation = LinearLayout.HORIZONTAL
          addView(headerButton("A−", "Smaller lyrics") { changeFontScale(-FONT_STEP) }.apply { textSize = 13f }, LinearLayout.LayoutParams(dp(36f), ViewGroup.LayoutParams.MATCH_PARENT))
          addView(headerButton("A+", "Larger lyrics") { changeFontScale(FONT_STEP) }.apply { textSize = 15f }, LinearLayout.LayoutParams(dp(36f), ViewGroup.LayoutParams.MATCH_PARENT))
        },
        FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.START).apply { leftMargin = dp(44f) },
      )
      addView(
        LinearLayout(context).apply {
          orientation = LinearLayout.HORIZONTAL
          addView(headerButton("↗", "Open KineSync") { openApp() }, LinearLayout.LayoutParams(dp(40f), ViewGroup.LayoutParams.MATCH_PARENT))
          addView(headerButton("—", "Tuck the lyrics into the bubble") { collapseCard() }, LinearLayout.LayoutParams(dp(40f), ViewGroup.LayoutParams.MATCH_PARENT))
          addView(headerButton("✕", "Close floating lyrics") { dismiss() }, LinearLayout.LayoutParams(dp(40f), ViewGroup.LayoutParams.MATCH_PARENT))
        },
        FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.END),
      )
    }
    val body = FrameLayout(this)
    val view = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = GradientDrawable().apply {
        setCornerRadius(radius)
        setColor(Color.parseColor("#F00E0E10"))
        setStroke(dp(1f), Color.parseColor("#26FFFFFF"))
      }
      elevation = dp(10f).toFloat()
      clipToOutline = true
      outlineProvider = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, radius)
      }
      addView(header, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(34f)))
      addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      // A second finger anywhere on the card belongs to the drag on the top bar
      // (that is how the card is resized), not to the lyrics under it.
      isMotionEventSplittingEnabled = false
    }
    val height = prefs.getInt("cardHeight", dp(236f)).coerceIn(minCardHeight(), maxCardHeight())
    val params = overlayParams(cardWidth(), height).apply {
      x = (screenWidth - width) / 2
      y = prefs.getInt("cardY", dp(96f)).coerceIn(0, max(0, screenHeight - height))
    }
    header.setOnTouchListener(CardDrag(view, params))
    if (!safeAdd(view, params)) return
    card = view
    cardParams = params
    cardBody = body
    startSurface()
  }

  private fun minCardHeight() = dp(120f)
  private fun maxCardHeight() = max(minCardHeight(), (screenHeight * 0.85f).roundToInt())

  private fun changeFontScale(step: Float) {
    val next = ((fontScale + step) * 100).roundToInt() / 100f
    fontScale = next.coerceIn(MIN_FONT_SCALE, MAX_FONT_SCALE)
    prefs.edit().putFloat("fontScale", fontScale).apply()
    emit()
  }

  private fun toggleControls() {
    controls = !controls
    prefs.edit().putBoolean("controls", controls).apply()
    controlsToggle?.on = controls
    emit()
  }

  private fun hideCard() {
    stopSurface()
    controlsToggle = null
    safeRemove(card)
    card = null
    cardParams = null
    cardBody = null
  }

  /**
   * One finger on the top bar moves the card. Holding it and pinching with a
   * second finger changes the card's height (the top edge stays put).
   */
  private inner class CardDrag(private val view: View, private val params: WindowManager.LayoutParams) : View.OnTouchListener {
    private var downX = 0f
    private var downY = 0f
    private var startX = 0
    private var startY = 0
    private var resizing = false
    // After a resize, the rest of the touch does not move the card.
    private var moveLocked = false
    private var startSpan = 1f
    private var startHeight = 0

    private fun span(event: MotionEvent) = max(1f, hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1)))

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouch(v: View, event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
          startX = params.x
          startY = params.y
          resizing = false
          moveLocked = false
        }
        MotionEvent.ACTION_POINTER_DOWN -> if (event.pointerCount == 2) {
          resizing = true
          moveLocked = true
          startSpan = span(event)
          startHeight = params.height
        }
        MotionEvent.ACTION_MOVE -> {
          if (resizing && event.pointerCount >= 2) {
            params.height = (startHeight * span(event) / startSpan).roundToInt().coerceIn(minCardHeight(), maxCardHeight())
            params.y = params.y.coerceIn(0, max(0, screenHeight - params.height))
            safeUpdate(view, params)
          } else if (!moveLocked) {
            params.x = (startX + event.rawX - downX).roundToInt().coerceIn(-params.width / 2, screenWidth - params.width / 2)
            params.y = (startY + event.rawY - downY).roundToInt().coerceIn(0, max(0, screenHeight - params.height))
            safeUpdate(view, params)
          }
        }
        MotionEvent.ACTION_POINTER_UP -> if (resizing) {
          resizing = false
          prefs.edit().putInt("cardHeight", params.height).apply()
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          if (resizing) prefs.edit().putInt("cardHeight", params.height).apply()
          resizing = false
          prefs.edit().putInt("cardY", params.y).apply()
        }
      }
      return true
    }
  }

  /** The playback controls toggle: a play triangle and pause bars, lit when the controls show. */
  private inner class ControlsIcon(context: Context) : View(context) {
    var on = false
      set(value) {
        field = value
        invalidate()
      }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val triangle = Path()

    init {
      isClickable = true
      isFocusable = true
    }

    override fun onDraw(canvas: Canvas) {
      super.onDraw(canvas)
      paint.color = if (on) Color.parseColor("#A8F0CF") else Color.parseColor("#D9FFFFFF")
      val h = dp(12f).toFloat()
      val cx = width / 2f
      val cy = height / 2f
      val left = cx - dp(9f)
      triangle.reset()
      triangle.moveTo(left, cy - h / 2)
      triangle.lineTo(left + h * 0.8f, cy)
      triangle.lineTo(left, cy + h / 2)
      triangle.close()
      canvas.drawPath(triangle, paint)
      val bar = dp(2.5f).toFloat()
      val barLeft = cx + dp(2f)
      canvas.drawRect(barLeft, cy - h / 2, barLeft + bar, cy + h / 2, paint)
      canvas.drawRect(barLeft + bar * 2, cy - h / 2, barLeft + bar * 3, cy + h / 2, paint)
      if (on) canvas.drawRect(cx - dp(9f), cy + h / 2 + dp(4f), cx + dp(9f), cy + h / 2 + dp(5.5f), paint)
    }
  }

  private fun openApp() {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
    startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
  }

  // ---- React Native surface ----

  private fun reactHost(): ReactHost? = (application as? ReactApplication)?.reactHost

  private fun startSurface() {
    if (surface != null) return
    val body = cardBody ?: return
    val host = reactHost() ?: return
    try {
      val next = host.createSurface(this, COMPONENT, Bundle())
      val view = next.view ?: return
      body.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      next.start()
      surface = next
      keepHostRunning(host)
    } catch (error: Exception) {
      Log.w(TAG, "Could not start the floating lyrics surface", error)
    }
  }

  private fun stopSurface() {
    val current = surface ?: return
    surface = null
    try {
      (current.view?.parent as? ViewGroup)?.removeView(current.view)
      current.stop()
    } catch (error: Exception) {
      Log.w(TAG, "Could not stop the floating lyrics surface", error)
    }
    releaseHost()
  }

  /**
   * React Native pauses its frame loop, timers and animations when KineSync's
   * activity goes to the background. While the card is open the lyrics must
   * keep moving, so the host is resumed without an activity for that time.
   */
  private fun keepHostRunning(host: ReactHost) {
    if (appVisible || resumedHost || host.lifecycleState == LifecycleState.RESUMED) return
    host.onHostResume(null)
    resumedHost = true
  }

  /** Back to paused once the card closes, while KineSync stays in the background. */
  private fun releaseHost() {
    if (!resumedHost) return
    resumedHost = false
    if (appVisible) return
    try {
      reactHost()?.onHostPause()
    } catch (error: Exception) {
      Log.w(TAG, "Could not pause React Native", error)
    }
  }
}
