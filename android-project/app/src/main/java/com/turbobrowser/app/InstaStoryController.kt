package com.turbobrowser.app

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ContentValues
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.text.TextUtils
import android.util.TypedValue
import android.view.DragEvent
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

class InstaStoryController(
    private val activity: Activity,
    private val store: BrowserStore,
    private val overlayRoot: FrameLayout,
    private val onPickImages: () -> Unit,
    private val onVisibilityChanged: () -> Unit
) {

    enum class LayoutTemplate(val label: String, val slotCount: Int) {
        FULL("Full", 1),
        SPLIT("Split 2", 2),
        TRIPLE("Triple 3", 3),
        POLAROID("Polaroid", 1),
        QUAD("Grid 2×2", 4),
        FRAME("Editorial", 1)
    }

    private data class BgTheme(
        val id: String,
        val name: String,
        val startColor: Int,
        val endColor: Int,
        val lightText: Boolean
    )

    private val bgThemes = listOf(
        BgTheme("obsidian", "Obsidian", Color.parseColor("#050507"), Color.parseColor("#181B26"), true),
        BgTheme("vermilion", "Vermilion", Color.parseColor("#FF4D2A"), Color.parseColor("#5F0F1B"), true),
        BgTheme("aurora", "Aurora", Color.parseColor("#0F172A"), Color.parseColor("#0D9488"), true),
        BgTheme("sunset", "Sunset", Color.parseColor("#F97316"), Color.parseColor("#6D28D9"), true),
        BgTheme("emerald", "Emerald", Color.parseColor("#065F46"), Color.parseColor("#022C22"), true),
        BgTheme("pearl", "Pearl", Color.parseColor("#F8FAFC"), Color.parseColor("#E2E8F0"), false)
    )

    var isOpen: Boolean = false
        private set

    private var currentTemplate: LayoutTemplate = LayoutTemplate.TRIPLE
    private var currentBgIndex: Int = 0
    private var captionText: String = ""
    private var coverMode: Boolean = true
    private var selectedPhotoIndex: Int? = null
    private var isExporting: Boolean = false

    private val pickedUris = mutableListOf<Uri>()
    private val thumbCache = mutableMapOf<String, Bitmap>()
    private val slotAssignments = mutableMapOf<Int, Int>() // slotIndex -> pickedUris index

    private var built = false
    private lateinit var rootLayout: LinearLayout
    private lateinit var headerTitle: TextView
    private lateinit var headerSub: TextView
    private lateinit var btnBack: ImageButton
    private lateinit var btnDownload: TextView
    private lateinit var canvasContainer: FrameLayout
    private lateinit var storyCard: FrameLayout
    private lateinit var templateStrip: LinearLayout
    private lateinit var themeStrip: LinearLayout
    private lateinit var btnFitToggle: TextView
    private lateinit var btnCaption: TextView
    private lateinit var btnClear: TextView
    private lateinit var photosCountLabel: TextView
    private lateinit var photosTray: LinearLayout

    private fun dp(value: Int): Int =
        (value * activity.resources.displayMetrics.density).toInt()

    private fun isLight(): Boolean = !store.darkMode

    fun openOverlay() {
        if (!built) buildUi()
        isOpen = true
        overlayRoot.visibility = View.VISIBLE
        overlayRoot.bringToFront()
        refreshTheme()
        renderTemplates()
        renderThemes()
        renderStoryCard()
        renderPhotoTray()
        onVisibilityChanged()
    }

    fun handleBack(): Boolean {
        if (!isOpen) return false
        isOpen = false
        overlayRoot.visibility = View.GONE
        onVisibilityChanged()
        return true
    }

    fun onImagesPicked(uris: List<Uri>) {
        if (uris.isEmpty()) return
        var firstAddedIndex: Int? = null
        uris.forEach { uri ->
            val key = uri.toString()
            if (pickedUris.none { it.toString() == key }) {
                val idx = pickedUris.size
                pickedUris.add(uri)
                if (firstAddedIndex == null) firstAddedIndex = idx
                decodeThumbAsync(uri)
            }
        }
        // Auto-fill empty slots so user instantly sees a gorgeous story preview
        val startIdx = firstAddedIndex ?: 0
        var cursor = startIdx
        for (slot in 0 until currentTemplate.slotCount) {
            if (!slotAssignments.containsKey(slot) && cursor < pickedUris.size) {
                slotAssignments[slot] = cursor
                cursor++
            }
        }
        if (built) {
            renderStoryCard()
            renderPhotoTray()
        }
        Toast.makeText(
            activity,
            "${uris.size} photo${if (uris.size > 1) "s" else ""} added · Drag onto story!",
            Toast.LENGTH_SHORT
        ).show()
    }

    private fun decodeThumbAsync(uri: Uri) {
        val key = uri.toString()
        if (thumbCache.containsKey(key)) return
        Thread {
            val bmp = decodeSampledBitmap(uri, 280)
            if (bmp != null) {
                activity.runOnUiThread {
                    thumbCache[key] = bmp
                    if (built && isOpen) {
                        renderPhotoTray()
                        renderStoryCard()
                    }
                }
            }
        }.start()
    }

    private fun decodeSampledBitmap(uri: Uri, maxDim: Int): Bitmap? {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            activity.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, bounds)
            }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            while (bounds.outWidth / sample > maxDim || bounds.outHeight / sample > maxDim) {
                sample *= 2
            }
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            activity.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, opts)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun buildUi() {
        built = true
        overlayRoot.removeAllViews()

        rootLayout = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        // Top Bar
        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(14), dp(14), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        btnBack = ImageButton(activity).apply {
            setImageResource(R.drawable.ic_nav_close)
            scaleType = ImageView.ScaleType.FIT_CENTER
            setPadding(dp(9), dp(9), dp(9), dp(9))
            layoutParams = LinearLayout.LayoutParams(dp(38), dp(38))
            setOnClickListener { handleBack() }
        }

        val titleCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), 0, dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        headerTitle = TextView(activity).apply {
            text = "InstaStory"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
        }
        headerSub = TextView(activity).apply {
            text = "Compact Preview · Saves 1080×1920 HD"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        titleCol.addView(headerTitle)
        titleCol.addView(headerSub)

        btnDownload = TextView(activity).apply {
            text = "Download HD"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(15), dp(9), dp(15), dp(9))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(999).toFloat()
                setColor(Color.parseColor("#FF4D2A"))
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { exportFullHdStory() }
        }

        topBar.addView(btnBack)
        topBar.addView(titleCol)
        topBar.addView(btnDownload)
        rootLayout.addView(topBar)

        // Centered Compact 9:16 Story Stage
        canvasContainer = FrameLayout(activity).apply {
            setPadding(dp(18), dp(6), dp(18), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }

        storyCard = FrameLayout(activity).apply {
            clipToOutline = true
            elevation = dp(10).toFloat()
            layoutParams = FrameLayout.LayoutParams(dp(208), dp(370), Gravity.CENTER)
        }
        canvasContainer.addView(storyCard)
        canvasContainer.addOnLayoutChangeListener { _, left, top, right, bottom, _, _, _, _ ->
            val availW = right - left - dp(32)
            val availH = bottom - top - dp(12)
            if (availW > 80 && availH > 120) {
                var cardH = availH
                var cardW = (cardH * 9f / 16f).toInt()
                if (cardW > availW) {
                    cardW = availW
                    cardH = (cardW * 16f / 9f).toInt()
                }
                val lp = storyCard.layoutParams as FrameLayout.LayoutParams
                if (lp.width != cardW || lp.height != cardH) {
                    lp.width = cardW
                    lp.height = cardH
                    lp.gravity = Gravity.CENTER
                    storyCard.layoutParams = lp
                    storyCard.post { renderStoryCard() }
                }
            }
        }
        rootLayout.addView(canvasContainer)

        // Controls Panel (Templates + Themes + Quick Actions)
        val controlsWrap = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(8), dp(14), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        // Template chips strip
        val templateScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        templateStrip = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        templateScroll.addView(templateStrip)
        controlsWrap.addView(templateScroll)

        // Theme dots + quick buttons row
        val toolsRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }

        val themeScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        themeStrip = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        themeScroll.addView(themeStrip)

        btnFitToggle = makeToolChip("Cover") {
            coverMode = !coverMode
            btnFitToggle.text = if (coverMode) "Cover" else "Fit"
            renderStoryCard()
        }
        btnCaption = makeToolChip("Text") {
            promptCaptionDialog()
        }
        btnClear = makeToolChip("Clear") {
            slotAssignments.clear()
            captionText = ""
            selectedPhotoIndex = null
            renderStoryCard()
            renderPhotoTray()
        }

        toolsRow.addView(themeScroll)
        toolsRow.addView(btnFitToggle)
        toolsRow.addView(btnCaption)
        toolsRow.addView(btnClear)
        controlsWrap.addView(toolsRow)

        rootLayout.addView(controlsWrap)

        // Bottom "All Photos" Tray
        val trayPanel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(10), dp(14), dp(16))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            tag = "tray_panel"
        }

        val trayHeader = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
        }

        photosCountLabel = TextView(activity).apply {
            text = "All Photos"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val dragHint = TextView(activity).apply {
            text = "Drag onto card or tap"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            setTextColor(Color.parseColor("#8A8F9D"))
        }

        trayHeader.addView(photosCountLabel)
        trayHeader.addView(dragHint)
        trayPanel.addView(trayHeader)

        val trayScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        photosTray = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        trayScroll.addView(photosTray)
        trayPanel.addView(trayScroll)

        rootLayout.addView(trayPanel)
        overlayRoot.addView(rootLayout)
        refreshTheme()
    }

    private fun makeToolChip(label: String, onClick: () -> Unit): TextView {
        return TextView(activity).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(10), dp(6), dp(10), dp(6))
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(6) }
            setOnClickListener { onClick() }
        }
    }

    fun refreshTheme() {
        if (!built) return
        val light = isLight()
        val bg = if (light) Color.parseColor("#F5F5F7") else Color.parseColor("#050507")
        val panelBg = if (light) Color.parseColor("#FFFFFF") else Color.parseColor("#0E1016")
        val stroke = if (light) Color.parseColor("#18000000") else Color.parseColor("#22FFFFFF")
        val fg = if (light) Color.parseColor("#0B0C10") else Color.parseColor("#FAFAFA")
        val sub = if (light) Color.parseColor("#52525B") else Color.parseColor("#A1A1AA")
        val chipBg = if (light) Color.parseColor("#E8EAF0") else Color.parseColor("#191C26")

        overlayRoot.setBackgroundColor(bg)
        rootLayout.setBackgroundColor(bg)
        headerTitle.setTextColor(fg)
        headerSub.setTextColor(sub)
        photosCountLabel.setTextColor(fg)

        btnBack.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(chipBg)
            setStroke(dp(1), stroke)
        }
        btnBack.setColorFilter(fg)

        listOf(btnFitToggle, btnCaption, btnClear).forEach { chip ->
            chip.setTextColor(fg)
            chip.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(10).toFloat()
                setColor(chipBg)
                setStroke(dp(1), stroke)
            }
        }

        val trayPanel = rootLayout.findViewWithTag<LinearLayout>("tray_panel")
        trayPanel?.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadii = floatArrayOf(
                dp(22).toFloat(), dp(22).toFloat(),
                dp(22).toFloat(), dp(22).toFloat(),
                0f, 0f, 0f, 0f
            )
            setColor(panelBg)
            setStroke(dp(1), stroke)
        }

        renderTemplates()
        renderThemes()
        renderStoryCard()
        renderPhotoTray()
    }

    private fun renderTemplates() {
        if (!built) return
        templateStrip.removeAllViews()
        val light = isLight()
        val inactiveBg = if (light) Color.parseColor("#E8EAF0") else Color.parseColor("#141720")
        val inactiveFg = if (light) Color.parseColor("#3F3F46") else Color.parseColor("#C4C7D4")
        val inactiveStroke = if (light) Color.parseColor("#18000000") else Color.parseColor("#1FFFFFFF")

        LayoutTemplate.values().forEachIndexed { idx, tpl ->
            val active = tpl == currentTemplate
            val chip = TextView(activity).apply {
                text = tpl.label
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(if (active) Color.WHITE else inactiveFg)
                setPadding(dp(13), dp(7), dp(13), dp(7))
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(999).toFloat()
                    setColor(if (active) Color.parseColor("#FF4D2A") else inactiveBg)
                    setStroke(dp(1), if (active) Color.parseColor("#FF6B4D") else inactiveStroke)
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { if (idx > 0) marginStart = dp(7) }
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    currentTemplate = tpl
                    // Ensure occupied slots still have photos cleanly
                    if (pickedUris.isNotEmpty() && slotAssignments.isEmpty()) {
                        for (s in 0 until tpl.slotCount) {
                            if (s < pickedUris.size) slotAssignments[s] = s
                        }
                    }
                    renderTemplates()
                    renderStoryCard()
                }
            }
            templateStrip.addView(chip)
        }
    }

    private fun renderThemes() {
        if (!built) return
        themeStrip.removeAllViews()
        bgThemes.forEachIndexed { idx, theme ->
            val selected = idx == currentBgIndex
            val swatch = View(activity).apply {
                background = GradientDrawable(
                    GradientDrawable.Orientation.TL_BR,
                    intArrayOf(theme.startColor, theme.endColor)
                ).apply {
                    shape = GradientDrawable.OVAL
                    setStroke(
                        dp(if (selected) 3 else 1),
                        if (selected) Color.parseColor("#FF4D2A") else Color.parseColor("#55FFFFFF")
                    )
                }
                layoutParams = LinearLayout.LayoutParams(dp(26), dp(26)).apply {
                    if (idx > 0) marginStart = dp(7)
                }
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    currentBgIndex = idx
                    renderThemes()
                    renderStoryCard()
                }
            }
            themeStrip.addView(swatch)
        }
    }

    private fun renderStoryCard() {
        if (!built) return
        storyCard.removeAllViews()
        val theme = bgThemes[currentBgIndex]
        storyCard.background = GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            intArrayOf(theme.startColor, theme.endColor)
        ).apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(18).toFloat()
            setStroke(dp(1), Color.parseColor("#2EFFFFFF"))
        }

        val w = if (storyCard.layoutParams.width > 0) storyCard.layoutParams.width else dp(208)
        val h = if (storyCard.layoutParams.height > 0) storyCard.layoutParams.height else dp(370)
        val scale = w / 1080f

        val rects = computeSlotRects(currentTemplate, w.toFloat(), h.toFloat(), scale)
        rects.forEachIndexed { slotIdx, rect ->
            val slotView = buildStorySlotView(slotIdx, rect, theme)
            if (currentTemplate == LayoutTemplate.POLAROID) {
                // White Polaroid frame wrapper
                val frame = FrameLayout(activity).apply {
                    setBackgroundColor(Color.WHITE)
                    elevation = dp(8).toFloat()
                    rotation = -2.2f
                    val pad = max(dp(7), (44 * scale).toInt())
                    val bottomPad = max(dp(26), (160 * scale).toInt())
                    val fw = (rect.width() + pad * 2).toInt()
                    val fh = (rect.height() + pad + bottomPad).toInt()
                    layoutParams = FrameLayout.LayoutParams(fw, fh).apply {
                        leftMargin = (rect.left - pad).toInt()
                        topMargin = (rect.top - pad).toInt()
                    }
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = dp(8).toFloat()
                        setColor(Color.WHITE)
                    }
                }
                val innerParams = FrameLayout.LayoutParams(rect.width().toInt(), rect.height().toInt()).apply {
                    leftMargin = max(dp(7), (44 * scale).toInt())
                    topMargin = max(dp(7), (44 * scale).toInt())
                }
                slotView.layoutParams = innerParams
                frame.addView(slotView)
                if (captionText.isNotBlank()) {
                    val cap = TextView(activity).apply {
                        text = captionText
                        setTextColor(Color.parseColor("#18181B"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                        setTypeface(typeface, Typeface.BOLD)
                        gravity = Gravity.CENTER
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                        layoutParams = FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.MATCH_PARENT,
                            max(dp(24), (150 * scale).toInt()),
                            Gravity.BOTTOM
                        ).apply { bottomMargin = dp(2) }
                    }
                    frame.addView(cap)
                }
                storyCard.addView(frame)
            } else {
                storyCard.addView(slotView)
            }
        }

        // Caption overlay (non-Polaroid templates)
        if (currentTemplate != LayoutTemplate.POLAROID && captionText.isNotBlank()) {
            val captionBadge = TextView(activity).apply {
                text = captionText
                setTextColor(if (theme.lightText) Color.WHITE else Color.parseColor("#0F172A"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setTypeface(typeface, Typeface.BOLD)
                gravity = Gravity.CENTER
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                setPadding(dp(12), dp(6), dp(12), dp(6))
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(10).toFloat()
                    setColor(
                        if (theme.lightText) Color.parseColor("#75000000")
                        else Color.parseColor("#C8FFFFFF")
                    )
                }
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                ).apply {
                    bottomMargin = dp(16)
                    leftMargin = dp(12)
                    rightMargin = dp(12)
                }
            }
            storyCard.addView(captionBadge)
        }
    }

    private fun buildStorySlotView(slotIdx: Int, rect: RectF, theme: BgTheme): FrameLayout {
        val assignedIdx = slotAssignments[slotIdx]
        val assignedUri = if (assignedIdx != null && assignedIdx in pickedUris.indices) pickedUris[assignedIdx] else null
        val bmp = if (assignedUri != null) thumbCache[assignedUri.toString()] else null

        val radiusPx = if (currentTemplate == LayoutTemplate.FULL) dp(18).toFloat() else dp(10).toFloat()
        val normalBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx
            setColor(
                if (assignedUri != null) Color.parseColor("#181A22")
                else if (theme.lightText) Color.parseColor("#20FFFFFF")
                else Color.parseColor("#14000000")
            )
            setStroke(
                dp(1),
                if (theme.lightText) Color.parseColor("#38FFFFFF") else Color.parseColor("#28000000"),
                if (assignedUri == null) dp(5).toFloat() else 0f,
                if (assignedUri == null) dp(4).toFloat() else 0f
            )
        }

        val slot = FrameLayout(activity).apply {
            clipToOutline = true
            background = normalBg
            layoutParams = FrameLayout.LayoutParams(rect.width().toInt(), rect.height().toInt()).apply {
                leftMargin = rect.left.toInt()
                topMargin = rect.top.toInt()
            }
        }

        if (bmp != null && !bmp.isRecycled) {
            val img = ImageView(activity).apply {
                setImageBitmap(bmp)
                scaleType = if (coverMode) ImageView.ScaleType.CENTER_CROP else ImageView.ScaleType.FIT_CENTER
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            }
            slot.addView(img)
        } else {
            val hintCol = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            }
            val plusTv = TextView(activity).apply {
                text = "+"
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
                setTextColor(if (theme.lightText) Color.parseColor("#CCFFFFFF") else Color.parseColor("#990F172A"))
                setTypeface(typeface, Typeface.BOLD)
                gravity = Gravity.CENTER
            }
            val dropTv = TextView(activity).apply {
                text = if (pickedUris.isEmpty()) "Add photo" else "Drop here"
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
                setTextColor(if (theme.lightText) Color.parseColor("#B0FFFFFF") else Color.parseColor("#880F172A"))
                gravity = Gravity.CENTER
            }
            hintCol.addView(plusTv)
            hintCol.addView(dropTv)
            slot.addView(hintCol)
        }

        // Tap to assign selected photo OR open picker when empty
        slot.setOnClickListener {
            val sel = selectedPhotoIndex
            if (sel != null && sel in pickedUris.indices) {
                slotAssignments[slotIdx] = sel
                selectedPhotoIndex = null
                renderStoryCard()
                renderPhotoTray()
            } else if (pickedUris.isEmpty()) {
                onPickImages()
            } else if (assignedUri != null) {
                // Toggle clear confirm
                slotAssignments.remove(slotIdx)
                renderStoryCard()
                Toast.makeText(activity, "Slot cleared · Tap or drag a photo", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(activity, "Select or drag a photo from All Photos below", Toast.LENGTH_SHORT).show()
            }
        }

        // Native Drag-and-Drop receiver
        slot.setOnDragListener { view, event ->
            when (event.action) {
                DragEvent.ACTION_DRAG_STARTED -> true
                DragEvent.ACTION_DRAG_ENTERED -> {
                    view.background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = radiusPx
                        setColor(Color.parseColor("#44FF4D2A"))
                        setStroke(dp(3), Color.parseColor("#FF4D2A"))
                    }
                    true
                }
                DragEvent.ACTION_DRAG_EXITED, DragEvent.ACTION_DRAG_ENDED -> {
                    view.background = normalBg
                    true
                }
                DragEvent.ACTION_DROP -> {
                    view.background = normalBg
                    val item = event.clipData?.getItemAt(0)?.text?.toString()
                    val photoIdx = item?.toIntOrNull()
                    if (photoIdx != null && photoIdx in pickedUris.indices) {
                        slotAssignments[slotIdx] = photoIdx
                        selectedPhotoIndex = null
                        renderStoryCard()
                        renderPhotoTray()
                    }
                    true
                }
                else -> false
            }
        }

        return slot
    }

    private fun renderPhotoTray() {
        if (!built) return
        photosTray.removeAllViews()
        photosCountLabel.text = if (pickedUris.isEmpty()) "All Photos" else "All Photos (${pickedUris.size})"
        val light = isLight()

        // "+ Add Photos" tile
        val addBtn = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(14).toFloat()
                setColor(if (light) Color.parseColor("#FFF1EE") else Color.parseColor("#2A1310"))
                setStroke(dp(1), Color.parseColor("#FF4D2A"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(64), dp(64)).apply {
                marginEnd = dp(9)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { onPickImages() }
        }
        addBtn.addView(TextView(activity).apply {
            text = "+"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            setTextColor(Color.parseColor("#FF4D2A"))
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        })
        addBtn.addView(TextView(activity).apply {
            text = "Add"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
            setTextColor(Color.parseColor("#FF4D2A"))
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        })
        photosTray.addView(addBtn)

        pickedUris.forEachIndexed { idx, uri ->
            val selected = selectedPhotoIndex == idx
            val holder = FrameLayout(activity).apply {
                clipToOutline = true
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(14).toFloat()
                    setColor(Color.parseColor("#181B24"))
                    setStroke(
                        dp(if (selected) 3 else 1),
                        if (selected) Color.parseColor("#FF4D2A") else Color.parseColor("#30FFFFFF")
                    )
                }
                layoutParams = LinearLayout.LayoutParams(dp(64), dp(64)).apply {
                    marginEnd = dp(9)
                }
            }

            val img = ImageView(activity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            }
            val bmp = thumbCache[uri.toString()]
            if (bmp != null && !bmp.isRecycled) {
                img.setImageBitmap(bmp)
            } else {
                decodeThumbAsync(uri)
            }
            holder.addView(img)

            // Smooth tap-to-select + touch/long-press Drag & Drop
            var downX = 0f
            var downY = 0f
            var startedDrag = false
            holder.setOnTouchListener { v, ev ->
                when (ev.action) {
                    MotionEvent.ACTION_DOWN -> {
                        downX = ev.x
                        downY = ev.y
                        startedDrag = false
                        false
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = abs(ev.x - downX)
                        val dy = abs(ev.y - downY)
                        if (!startedDrag && dy > dp(12) && dy > dx) {
                            startedDrag = true
                            startPhotoDrag(v, idx)
                            true
                        } else {
                            false
                        }
                    }
                    else -> false
                }
            }

            holder.setOnLongClickListener { v ->
                startPhotoDrag(v, idx)
                true
            }

            holder.setOnClickListener {
                selectedPhotoIndex = if (selectedPhotoIndex == idx) null else idx
                renderPhotoTray()
                if (selectedPhotoIndex != null) {
                    Toast.makeText(activity, "Now tap any story slot to place it", Toast.LENGTH_SHORT).show()
                }
            }

            photosTray.addView(holder)
        }
    }

    private fun startPhotoDrag(view: View, photoIndex: Int) {
        val clip = ClipData.newPlainText("story_photo", photoIndex.toString())
        val shadow = View.DragShadowBuilder(view)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            view.startDragAndDrop(clip, shadow, photoIndex, 0)
        } else {
            @Suppress("DEPRECATION")
            view.startDrag(clip, shadow, photoIndex, 0)
        }
    }

    private fun promptCaptionDialog() {
        val input = EditText(activity).apply {
            setText(captionText)
            hint = "Write a story caption…"
            setPadding(dp(16), dp(12), dp(16), dp(12))
            maxLines = 2
        }
        AlertDialog.Builder(activity)
            .setTitle("Story Caption")
            .setView(input)
            .setPositiveButton("Apply") { _, _ ->
                captionText = input.text.toString().trim()
                renderStoryCard()
            }
            .setNeutralButton("Clear") { _, _ ->
                captionText = ""
                renderStoryCard()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    /**
     * Exact same proportional geometry used for both the compact preview card
     * AND the exported 1080×1920 full-screen HD image.
     */
    private fun computeSlotRects(tpl: LayoutTemplate, w: Float, h: Float, scale: Float): List<RectF> {
        val gap = 22f * scale
        val pad = 42f * scale
        return when (tpl) {
            LayoutTemplate.FULL -> listOf(RectF(0f, 0f, w, h))
            LayoutTemplate.SPLIT -> {
                val halfH = (h - pad * 2 - gap) / 2f
                listOf(
                    RectF(pad, pad, w - pad, pad + halfH),
                    RectF(pad, pad + halfH + gap, w - pad, h - pad)
                )
            }
            LayoutTemplate.TRIPLE -> {
                val topH = (h - pad * 2 - gap) * 0.54f
                val botTop = pad + topH + gap
                val halfW = (w - pad * 2 - gap) / 2f
                listOf(
                    RectF(pad, pad, w - pad, pad + topH),
                    RectF(pad, botTop, pad + halfW, h - pad),
                    RectF(pad + halfW + gap, botTop, w - pad, h - pad)
                )
            }
            LayoutTemplate.POLAROID -> {
                val pW = w * 0.78f
                val pH = h * 0.54f
                val left = (w - pW) / 2f
                val top = (h - pH) / 2f - 70f * scale
                listOf(RectF(left, top, left + pW, top + pH))
            }
            LayoutTemplate.QUAD -> {
                val cellW = (w - pad * 2 - gap) / 2f
                val cellH = (h - pad * 2 - gap) / 2f
                listOf(
                    RectF(pad, pad, pad + cellW, pad + cellH),
                    RectF(pad + cellW + gap, pad, w - pad, pad + cellH),
                    RectF(pad, pad + cellH + gap, pad + cellW, h - pad),
                    RectF(pad + cellW + gap, pad + cellH + gap, w - pad, h - pad)
                )
            }
            LayoutTemplate.FRAME -> {
                val insetX = 86f * scale
                val insetY = 170f * scale
                listOf(RectF(insetX, insetY, w - insetX, h - insetY))
            }
        }
    }

    private fun exportFullHdStory() {
        if (isExporting) return
        if (slotAssignments.isEmpty()) {
            Toast.makeText(activity, "Add or drag at least one photo first!", Toast.LENGTH_SHORT).show()
            return
        }
        isExporting = true
        btnDownload.text = "Saving…"
        btnDownload.isEnabled = false

        val tpl = currentTemplate
        val theme = bgThemes[currentBgIndex]
        val cap = captionText
        val isCover = coverMode
        val assignmentsCopy = slotAssignments.toMap()
        val urisCopy = pickedUris.toList()

        Thread {
            try {
                val outW = 1080
                val outH = 1920
                val bitmap = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(bitmap)

                // Background gradient
                val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = LinearGradient(
                        0f, 0f, outW.toFloat(), outH.toFloat(),
                        theme.startColor, theme.endColor,
                        Shader.TileMode.CLAMP
                    )
                }
                canvas.drawRect(0f, 0f, outW.toFloat(), outH.toFloat(), bgPaint)

                val rects = computeSlotRects(tpl, outW.toFloat(), outH.toFloat(), 1f)
                val corner = if (tpl == LayoutTemplate.FULL) 0f else 42f

                if (tpl == LayoutTemplate.POLAROID && rects.isNotEmpty()) {
                    val r = rects[0]
                    canvas.save()
                    canvas.rotate(-2.2f, outW / 2f, outH / 2f)
                    val frameRect = RectF(r.left - 44f, r.top - 44f, r.right + 44f, r.bottom + 170f)
                    val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.WHITE
                        setShadowLayer(42f, 0f, 18f, Color.parseColor("#66000000"))
                    }
                    canvas.drawRoundRect(frameRect, 28f, 28f, shadowPaint)
                    val photoIdx = assignmentsCopy[0]
                    val bmp = if (photoIdx != null && photoIdx in urisCopy.indices) {
                        decodeSampledBitmap(urisCopy[photoIdx], 2048)
                    } else null
                    drawPhotoInRect(canvas, bmp, r, 12f, isCover)
                    bmp?.recycle()

                    if (cap.isNotBlank()) {
                        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                            color = Color.parseColor("#18181B")
                            textSize = 52f
                            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                            textAlign = Paint.Align.CENTER
                        }
                        canvas.drawText(cap, frameRect.centerX(), r.bottom + 106f, textPaint)
                    }
                    canvas.restore()
                } else {
                    rects.forEachIndexed { slotIdx, rect ->
                        val photoIdx = assignmentsCopy[slotIdx]
                        if (photoIdx != null && photoIdx in urisCopy.indices) {
                            val bmp = decodeSampledBitmap(urisCopy[photoIdx], 2048)
                            drawPhotoInRect(canvas, bmp, rect, corner, isCover)
                            bmp?.recycle()
                        } else {
                            val emptyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                                color = if (theme.lightText) Color.parseColor("#22FFFFFF") else Color.parseColor("#14000000")
                            }
                            canvas.drawRoundRect(rect, corner, corner, emptyPaint)
                        }
                    }

                    if (cap.isNotBlank()) {
                        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                            color = if (theme.lightText) Color.WHITE else Color.parseColor("#0F172A")
                            textSize = 58f
                            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                            textAlign = Paint.Align.CENTER
                        }
                        val bounds = Rect()
                        textPaint.getTextBounds(cap, 0, cap.length, bounds)
                        val padX = 52f
                        val padY = 28f
                        val cy = outH - 170f
                        val pillRect = RectF(
                            outW / 2f - bounds.width() / 2f - padX,
                            cy - bounds.height() / 2f - padY,
                            outW / 2f + bounds.width() / 2f + padX,
                            cy + bounds.height() / 2f + padY
                        )
                        val pillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                            color = if (theme.lightText) Color.parseColor("#88000000") else Color.parseColor("#D9FFFFFF")
                        }
                        canvas.drawRoundRect(pillRect, 40f, 40f, pillPaint)
                        canvas.drawText(cap, outW / 2f, cy + bounds.height() / 2f - 4f, textPaint)
                    }
                }

                val savedName = saveBitmapToGallery(bitmap)
                bitmap.recycle()

                activity.runOnUiThread {
                    isExporting = false
                    btnDownload.text = "Download HD"
                    btnDownload.isEnabled = true
                    Toast.makeText(
                        activity,
                        "Saved 1080×1920 HD: $savedName",
                        Toast.LENGTH_LONG
                    ).show()
                }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    isExporting = false
                    btnDownload.text = "Download HD"
                    btnDownload.isEnabled = true
                    Toast.makeText(activity, "Save failed: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
    }

    private fun drawPhotoInRect(canvas: Canvas, bmp: Bitmap?, rect: RectF, radius: Float, cover: Boolean) {
        if (bmp == null || bmp.isRecycled) return
        canvas.save()
        val path = Path().apply {
            addRoundRect(rect, radius, radius, Path.Direction.CW)
        }
        canvas.clipPath(path)

        val srcW = bmp.width.toFloat()
        val srcH = bmp.height.toFloat()
        val dstW = rect.width()
        val dstH = rect.height()
        val scale = if (cover) max(dstW / srcW, dstH / srcH) else min(dstW / srcW, dstH / srcH)
        val dx = rect.left + (dstW - srcW * scale) / 2f
        val dy = rect.top + (dstH - srcH * scale) / 2f
        val matrix = Matrix().apply {
            postScale(scale, scale)
            postTranslate(dx, dy)
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        if (!cover) {
            canvas.drawColor(Color.parseColor("#111319"))
        }
        canvas.drawBitmap(bmp, matrix, paint)
        canvas.restore()
    }

    private fun saveBitmapToGallery(bitmap: Bitmap): String {
        val fileName = "Ryft_InstaStory_${System.currentTimeMillis()}.jpg"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/RyftInstaStory")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val resolver = activity.contentResolver
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore insert returned null")
            resolver.openOutputStream(uri)?.use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, 95, out)
            }
            values.clear()
            values.put(MediaStore.Images.Media.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        } else {
            @Suppress("DEPRECATION")
            val dir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
                "RyftInstaStory"
            )
            if (!dir.exists()) dir.mkdirs()
            val file = File(dir, fileName)
            FileOutputStream(file).use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, 95, out)
            }
        }
        return fileName
    }
}
