package com.turbobrowser.app

import android.app.Activity
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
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
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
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
import java.util.UUID
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

class InstaStoryController(
    private val activity: Activity,
    private val store: BrowserStore,
    private val overlayRoot: FrameLayout,
    private val onPickImages: () -> Unit,
    private val onVisibilityChanged: () -> Unit
) {

    enum class LayerShape(val label: String) {
        NORMAL("Sharp"),
        ROUNDED("Round"),
        CIRCLE("Circle"),
        POLAROID("Polaroid")
    }

    enum class TextStyleMode {
        PILL_DARK, PILL_LIGHT, CLEAN, VERMILION
    }

    private data class BgTheme(
        val id: String,
        val name: String,
        val startColor: Int,
        val endColor: Int,
        val lightText: Boolean
    )

    private data class PhotoAsset(
        val uri: Uri,
        val aspect: Float
    )

    private class StoryLayer(
        val id: String = UUID.randomUUID().toString(),
        val isPhoto: Boolean,
        val uri: Uri? = null,
        var aspect: Float = 1f,
        var text: String = "",
        var textStyle: TextStyleMode = TextStyleMode.PILL_DARK,
        var cx: Float = 0.5f,
        var cy: Float = 0.48f,
        var widthFrac: Float = 0.62f,
        var scale: Float = 1f,
        var rotationDeg: Float = 0f,
        var flipX: Boolean = false,
        var shape: LayerShape = LayerShape.ROUNDED
    )

    private val bgThemes = listOf(
        BgTheme("obsidian", "Obsidian", Color.parseColor("#050507"), Color.parseColor("#181B26"), true),
        BgTheme("vermilion", "Vermilion", Color.parseColor("#FF4D2A"), Color.parseColor("#5F0F1B"), true),
        BgTheme("aurora", "Aurora", Color.parseColor("#0F172A"), Color.parseColor("#0D9488"), true),
        BgTheme("sunset", "Sunset", Color.parseColor("#F97316"), Color.parseColor("#6D28D9"), true),
        BgTheme("emerald", "Emerald", Color.parseColor("#065F46"), Color.parseColor("#022C22"), true),
        BgTheme("midnight", "Midnight", Color.parseColor("#1E1B4B"), Color.parseColor("#09090B"), true),
        BgTheme("blush", "Blush", Color.parseColor("#FB7185"), Color.parseColor("#4C0519"), true),
        BgTheme("pearl", "Pearl", Color.parseColor("#F8FAFC"), Color.parseColor("#CBD5E1"), false)
    )

    var isOpen: Boolean = false
        private set

    private var currentBgIndex: Int = 0
    private var drawerMode: String = "photos" // "photos" | "bg" | "layouts"
    private var isExporting: Boolean = false

    private val pickedAssets = mutableListOf<PhotoAsset>()
    private val previewCache = mutableMapOf<String, Bitmap>()
    private val thumbCache = mutableMapOf<String, Bitmap>()
    private val layers = mutableListOf<StoryLayer>()
    private var selectedLayerId: String? = null

    private var built = false
    private lateinit var rootLayout: LinearLayout
    private lateinit var btnBack: ImageButton
    private lateinit var btnText: TextView
    private lateinit var btnBg: TextView
    private lateinit var btnLayouts: TextView
    private lateinit var btnDownload: TextView
    private lateinit var stageContainer: FrameLayout
    private lateinit var storyView: StoryCanvasView
    private lateinit var layerToolbar: LinearLayout
    private lateinit var btnShape: TextView
    private lateinit var btnEditText: TextView
    private lateinit var drawerHeader: TextView
    private lateinit var drawerAction: TextView
    private lateinit var drawerContent: LinearLayout

    private fun dp(value: Int): Int =
        (value * activity.resources.displayMetrics.density).toInt()

    private fun dpF(value: Float): Float =
        value * activity.resources.displayMetrics.density

    private fun isLight(): Boolean = !store.darkMode

    private fun selectedLayer(): StoryLayer? = layers.find { it.id == selectedLayerId }

    fun openOverlay() {
        if (!built) buildUi()
        isOpen = true
        overlayRoot.visibility = View.VISIBLE
        overlayRoot.bringToFront()
        refreshTheme()
        renderDrawer()
        updateLayerToolbar()
        storyView.invalidate()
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
        val addedAssets = mutableListOf<PhotoAsset>()
        Thread {
            uris.forEach { uri ->
                val key = uri.toString()
                if (pickedAssets.none { it.uri.toString() == key }) {
                    val aspect = readImageAspect(uri)
                    val asset = PhotoAsset(uri, aspect)
                    val thumb = decodeSampledBitmap(uri, 240)
                    val prev = decodeSampledBitmap(uri, 900)
                    synchronized(this) {
                        pickedAssets.add(asset)
                        if (thumb != null) thumbCache[key] = thumb
                        if (prev != null) previewCache[key] = prev
                    }
                    addedAssets.add(asset)
                }
            }
            activity.runOnUiThread {
                // Auto-place first few picked photos nicely staggered onto the canvas
                addedAssets.take(4).forEachIndexed { idx, asset ->
                    val offset = (idx - 1.2f) * 0.06f
                    addPhotoLayer(asset, 0.5f + offset, 0.46f + offset * 1.1f)
                }
                if (built && isOpen) {
                    drawerMode = "photos"
                    renderDrawer()
                    storyView.invalidate()
                }
                Toast.makeText(
                    activity,
                    "${uris.size} photo${if (uris.size > 1) "s" else ""} added · Drag, pinch & rotate!",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }.start()
    }

    private fun readImageAspect(uri: Uri): Float {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            activity.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, bounds)
            }
            if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                bounds.outWidth.toFloat() / bounds.outHeight.toFloat()
            } else 1f
        } catch (_: Exception) {
            1f
        }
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

    private fun addPhotoLayer(asset: PhotoAsset, cx: Float = 0.5f, cy: Float = 0.48f) {
        val rot = ((Math.random() - 0.5) * 12.0).toFloat()
        val layer = StoryLayer(
            isPhoto = true,
            uri = asset.uri,
            aspect = asset.aspect,
            cx = cx.coerceIn(0.14f, 0.86f),
            cy = cy.coerceIn(0.14f, 0.86f),
            widthFrac = if (asset.aspect > 1.25f) 0.72f else 0.56f,
            scale = 1f,
            rotationDeg = rot,
            shape = LayerShape.ROUNDED
        )
        layers.add(layer)
        selectedLayerId = layer.id
        if (built) {
            updateLayerToolbar()
            storyView.invalidate()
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

        // Ultra-Clean Minimal Top Bar (Instagram Stories Feel)
        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        btnBack = ImageButton(activity).apply {
            setImageResource(R.drawable.ic_nav_close)
            scaleType = ImageView.ScaleType.FIT_CENTER
            setPadding(dp(9), dp(9), dp(9), dp(9))
            layoutParams = LinearLayout.LayoutParams(dp(36), dp(36))
            setOnClickListener { handleBack() }
        }

        val midTools = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        btnText = makeTopPill("Aa") { promptTextDialog(null) }
        btnBg = makeTopPill("BG") {
            drawerMode = if (drawerMode == "bg") "photos" else "bg"
            renderDrawer()
        }
        btnLayouts = makeTopPill("Grid") {
            drawerMode = if (drawerMode == "layouts") "photos" else "layouts"
            renderDrawer()
        }
        midTools.addView(btnText)
        midTools.addView(btnBg)
        midTools.addView(btnLayouts)

        btnDownload = TextView(activity).apply {
            text = "Save HD"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(14), dp(8), dp(14), dp(8))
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
        topBar.addView(midTools)
        topBar.addView(btnDownload)
        rootLayout.addView(topBar)

        // Centered Freeform 9:16 Story Stage
        stageContainer = FrameLayout(activity).apply {
            setPadding(dp(14), dp(4), dp(14), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }

        storyView = StoryCanvasView(activity).apply {
            clipToOutline = true
            elevation = dp(10).toFloat()
            layoutParams = FrameLayout.LayoutParams(dp(260), dp(462), Gravity.CENTER)
        }
        stageContainer.addView(storyView)
        stageContainer.addOnLayoutChangeListener { _, left, top, right, bottom, _, _, _, _ ->
            val availW = right - left - dp(24)
            val availH = bottom - top - dp(8)
            if (availW > 80 && availH > 120) {
                var cardH = availH
                var cardW = (cardH * 9f / 16f).toInt()
                if (cardW > availW) {
                    cardW = availW
                    cardH = (cardW * 16f / 9f).toInt()
                }
                val lp = storyView.layoutParams as FrameLayout.LayoutParams
                if (lp.width != cardW || lp.height != cardH) {
                    lp.width = cardW
                    lp.height = cardH
                    lp.gravity = Gravity.CENTER
                    storyView.layoutParams = lp
                }
            }
        }
        rootLayout.addView(stageContainer)

        // Contextual Layer Toolbar (ONLY visible when a layer is selected!)
        layerToolbar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        btnShape = makeActionChip("Round") {
            val l = selectedLayer() ?: return@makeActionChip
            val next = LayerShape.values()[(l.shape.ordinal + 1) % LayerShape.values().size]
            l.shape = next
            updateLayerToolbar()
            storyView.invalidate()
        }
        btnEditText = makeActionChip("Edit") {
            val l = selectedLayer() ?: return@makeActionChip
            if (!l.isPhoto) promptTextDialog(l)
        }
        val btnFlip = makeActionChip("Flip") {
            val l = selectedLayer() ?: return@makeActionChip
            l.flipX = !l.flipX
            storyView.invalidate()
        }
        val btnFront = makeActionChip("Top") {
            val l = selectedLayer() ?: return@makeActionChip
            layers.remove(l)
            layers.add(l)
            storyView.invalidate()
        }
        val btnBackZ = makeActionChip("Back") {
            val l = selectedLayer() ?: return@makeActionChip
            layers.remove(l)
            layers.add(0, l)
            storyView.invalidate()
        }
        val btnCopy = makeActionChip("Copy") {
            val l = selectedLayer() ?: return@makeActionChip
            val dup = StoryLayer(
                isPhoto = l.isPhoto,
                uri = l.uri,
                aspect = l.aspect,
                text = l.text,
                textStyle = l.textStyle,
                cx = (l.cx + 0.06f).coerceAtMost(0.88f),
                cy = (l.cy + 0.05f).coerceAtMost(0.88f),
                widthFrac = l.widthFrac,
                scale = l.scale,
                rotationDeg = l.rotationDeg + 4f,
                flipX = l.flipX,
                shape = l.shape
            )
            layers.add(dup)
            selectedLayerId = dup.id
            storyView.invalidate()
        }
        val btnDel = makeActionChip("Del", Color.parseColor("#38E11D48"), Color.parseColor("#FB7185")) {
            val l = selectedLayer() ?: return@makeActionChip
            layers.remove(l)
            selectedLayerId = null
            updateLayerToolbar()
            storyView.invalidate()
        }

        layerToolbar.addView(btnShape)
        layerToolbar.addView(btnEditText)
        layerToolbar.addView(btnFlip)
        layerToolbar.addView(btnFront)
        layerToolbar.addView(btnBackZ)
        layerToolbar.addView(btnCopy)
        layerToolbar.addView(btnDel)
        rootLayout.addView(layerToolbar)

        // Clean Bottom Drawer ("All Photos" + Backdrop + Auto-Layouts)
        val trayPanel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(9), dp(12), dp(14))
            tag = "tray_panel"
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val headerRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(7) }
        }

        drawerHeader = TextView(activity).apply {
            text = "All Photos"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        drawerAction = TextView(activity).apply {
            text = "Tap photo to place · Pinch & twist"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
            setTextColor(Color.parseColor("#8A8F9D"))
            setOnClickListener {
                if (drawerMode != "photos") {
                    drawerMode = "photos"
                    renderDrawer()
                }
            }
        }
        headerRow.addView(drawerHeader)
        headerRow.addView(drawerAction)
        trayPanel.addView(headerRow)

        val scroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        drawerContent = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        scroll.addView(drawerContent)
        trayPanel.addView(scroll)

        rootLayout.addView(trayPanel)
        overlayRoot.addView(rootLayout)
        refreshTheme()
    }

    private fun makeTopPill(label: String, onClick: () -> Unit): TextView {
        return TextView(activity).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(7), dp(12), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginStart = dp(4)
                marginEnd = dp(4)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
    }

    private fun makeActionChip(
        label: String,
        bgColor: Int = Color.parseColor("#1A1E28"),
        fgColor: Int = Color.WHITE,
        onClick: () -> Unit
    ): TextView {
        return TextView(activity).apply {
            text = label
            setTextColor(fgColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(9), dp(6), dp(9), dp(6))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(9).toFloat()
                setColor(bgColor)
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
    }

    private fun updateLayerToolbar() {
        if (!built) return
        val sel = selectedLayer()
        if (sel == null) {
            layerToolbar.visibility = View.GONE
        } else {
            layerToolbar.visibility = View.VISIBLE
            btnShape.visibility = if (sel.isPhoto) View.VISIBLE else View.GONE
            btnShape.text = sel.shape.label
            btnEditText.visibility = if (!sel.isPhoto) View.VISIBLE else View.GONE
        }
    }

    fun refreshTheme() {
        if (!built) return
        val light = isLight()
        val bg = if (light) Color.parseColor("#F5F5F7") else Color.parseColor("#050507")
        val panelBg = if (light) Color.parseColor("#FFFFFF") else Color.parseColor("#0D0F15")
        val stroke = if (light) Color.parseColor("#18000000") else Color.parseColor("#1FFFFFFF")
        val fg = if (light) Color.parseColor("#0B0C10") else Color.parseColor("#FAFAFA")
        val chipBg = if (light) Color.parseColor("#E6E8EE") else Color.parseColor("#161922")

        overlayRoot.setBackgroundColor(bg)
        rootLayout.setBackgroundColor(bg)
        drawerHeader.setTextColor(fg)
        layerToolbar.setBackgroundColor(if (light) Color.parseColor("#ECEDF2") else Color.parseColor("#0A0C11"))

        btnBack.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(chipBg)
            setStroke(dp(1), stroke)
        }
        btnBack.setColorFilter(fg)

        listOf(btnText, btnBg, btnLayouts).forEach { pill ->
            pill.setTextColor(fg)
            pill.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(999).toFloat()
                setColor(chipBg)
                setStroke(dp(1), stroke)
            }
        }

        val trayPanel = rootLayout.findViewWithTag<LinearLayout>("tray_panel")
        trayPanel?.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadii = floatArrayOf(
                dp(20).toFloat(), dp(20).toFloat(),
                dp(20).toFloat(), dp(20).toFloat(),
                0f, 0f, 0f, 0f
            )
            setColor(panelBg)
            setStroke(dp(1), stroke)
        }

        renderDrawer()
        storyView.invalidate()
    }

    private fun renderDrawer() {
        if (!built) return
        drawerContent.removeAllViews()
        val light = isLight()

        when (drawerMode) {
            "bg" -> {
                drawerHeader.text = "Backdrop"
                drawerAction.text = "Photos ›"
                drawerAction.setTextColor(Color.parseColor("#FF4D2A"))
                bgThemes.forEachIndexed { idx, theme ->
                    val active = idx == currentBgIndex
                    val dot = View(activity).apply {
                        background = GradientDrawable(
                            GradientDrawable.Orientation.TL_BR,
                            intArrayOf(theme.startColor, theme.endColor)
                        ).apply {
                            shape = GradientDrawable.RECTANGLE
                            cornerRadius = dp(12).toFloat()
                            setStroke(
                                dp(if (active) 3 else 1),
                                if (active) Color.parseColor("#FF4D2A") else Color.parseColor("#44FFFFFF")
                            )
                        }
                        layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply {
                            marginEnd = dp(9)
                        }
                        setOnClickListener {
                            currentBgIndex = idx
                            renderDrawer()
                            storyView.invalidate()
                        }
                    }
                    drawerContent.addView(dot)
                }
            }
            "layouts" -> {
                drawerHeader.text = "Quick Arrange"
                drawerAction.text = "Photos ›"
                drawerAction.setTextColor(Color.parseColor("#FF4D2A"))
                listOf(
                    "scatter" to "Scatter",
                    "polaroid" to "Polaroid Stack",
                    "split" to "Split 2",
                    "triple" to "Triple 3",
                    "quad" to "Grid 2×2"
                ).forEach { (key, label) ->
                    val chip = TextView(activity).apply {
                        text = label
                        setTextColor(if (light) Color.parseColor("#18181B") else Color.WHITE)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                        setTypeface(typeface, Typeface.BOLD)
                        setPadding(dp(14), dp(10), dp(14), dp(10))
                        background = GradientDrawable().apply {
                            shape = GradientDrawable.RECTANGLE
                            cornerRadius = dp(999).toFloat()
                            setColor(if (light) Color.parseColor("#E6E8EE") else Color.parseColor("#1B1E28"))
                            setStroke(dp(1), Color.parseColor("#2EFFFFFF"))
                        }
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.WRAP_CONTENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { marginEnd = dp(8) }
                        setOnClickListener { applyQuickArrange(key) }
                    }
                    drawerContent.addView(chip)
                }
            }
            else -> {
                drawerHeader.text = "All Photos (${pickedAssets.size})"
                drawerAction.text = "Pinch · Twist · Drag"
                drawerAction.setTextColor(Color.parseColor("#8A8F9D"))

                // "+ Add Photos" tile
                val addBtn = LinearLayout(activity).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = dp(13).toFloat()
                        setColor(if (light) Color.parseColor("#FFF1EE") else Color.parseColor("#2A1310"))
                        setStroke(dp(1), Color.parseColor("#FF4D2A"))
                    }
                    layoutParams = LinearLayout.LayoutParams(dp(54), dp(54)).apply {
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
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
                    setTextColor(Color.parseColor("#FF4D2A"))
                    setTypeface(typeface, Typeface.BOLD)
                    gravity = Gravity.CENTER
                })
                drawerContent.addView(addBtn)

                pickedAssets.forEach { asset ->
                    val frame = FrameLayout(activity).apply {
                        clipToOutline = true
                        background = GradientDrawable().apply {
                            shape = GradientDrawable.RECTANGLE
                            cornerRadius = dp(13).toFloat()
                            setColor(Color.parseColor("#181B24"))
                            setStroke(dp(1), Color.parseColor("#2FFFFFFF"))
                        }
                        layoutParams = LinearLayout.LayoutParams(dp(54), dp(54)).apply {
                            marginEnd = dp(8)
                        }
                        isClickable = true
                        isFocusable = true
                        setOnClickListener {
                            addPhotoLayer(
                                asset,
                                0.5f + ((Math.random() - 0.5) * 0.16).toFloat(),
                                0.48f + ((Math.random() - 0.5) * 0.16).toFloat()
                            )
                        }
                    }
                    val iv = ImageView(activity).apply {
                        scaleType = ImageView.ScaleType.CENTER_CROP
                        thumbCache[asset.uri.toString()]?.let { setImageBitmap(it) }
                        layoutParams = FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.MATCH_PARENT,
                            FrameLayout.LayoutParams.MATCH_PARENT
                        )
                    }
                    frame.addView(iv)
                    drawerContent.addView(frame)
                }
            }
        }
    }

    private fun applyQuickArrange(mode: String) {
        val photoPool = layers.filter { it.isPhoto && it.uri != null }.map {
            PhotoAsset(it.uri!!, it.aspect)
        }.ifEmpty { pickedAssets.toList() }

        if (photoPool.isEmpty()) {
            Toast.makeText(activity, "Add some photos first!", Toast.LENGTH_SHORT).show()
            return
        }
        val textLayers = layers.filter { !it.isPhoto }
        fun pick(i: Int) = photoPool[i % photoPool.size]

        val arranged = when (mode) {
            "split" -> listOf(
                StoryLayer(isPhoto = true, uri = pick(0).uri, aspect = pick(0).aspect, cx = 0.5f, cy = 0.27f, widthFrac = 0.88f, rotationDeg = 0f, shape = LayerShape.ROUNDED),
                StoryLayer(isPhoto = true, uri = pick(1).uri, aspect = pick(1).aspect, cx = 0.5f, cy = 0.72f, widthFrac = 0.88f, rotationDeg = 0f, shape = LayerShape.ROUNDED)
            )
            "triple" -> listOf(
                StoryLayer(isPhoto = true, uri = pick(0).uri, aspect = pick(0).aspect, cx = 0.5f, cy = 0.28f, widthFrac = 0.88f, rotationDeg = -1.5f, shape = LayerShape.ROUNDED),
                StoryLayer(isPhoto = true, uri = pick(1).uri, aspect = pick(1).aspect, cx = 0.28f, cy = 0.68f, widthFrac = 0.44f, rotationDeg = -3f, shape = LayerShape.POLAROID),
                StoryLayer(isPhoto = true, uri = pick(2).uri, aspect = pick(2).aspect, cx = 0.72f, cy = 0.70f, widthFrac = 0.44f, rotationDeg = 3.5f, shape = LayerShape.POLAROID)
            )
            "quad" -> listOf(
                0.27f to 0.30f, 0.73f to 0.30f, 0.27f to 0.68f, 0.73f to 0.68f
            ).mapIndexed { i, (cx, cy) ->
                StoryLayer(isPhoto = true, uri = pick(i).uri, aspect = pick(i).aspect, cx = cx, cy = cy, widthFrac = 0.44f, rotationDeg = if (i % 2 == 0) -2f else 2f, shape = LayerShape.ROUNDED)
            }
            "polaroid" -> {
                val cnt = min(3, photoPool.size)
                (0 until cnt).map { i ->
                    StoryLayer(
                        isPhoto = true,
                        uri = pick(i).uri,
                        aspect = pick(i).aspect,
                        cx = 0.5f + (i - (cnt - 1) / 2f) * 0.08f,
                        cy = 0.32f + i * 0.16f,
                        widthFrac = 0.74f,
                        rotationDeg = if (i % 2 == 0) -5f else 5f,
                        shape = LayerShape.POLAROID
                    )
                }
            }
            else -> {
                val cnt = min(max(4, photoPool.size), 12)
                (0 until cnt).map { i ->
                    StoryLayer(
                        isPhoto = true,
                        uri = pick(i).uri,
                        aspect = pick(i).aspect,
                        cx = 0.26f + ((i * 37) % 48) / 100f,
                        cy = 0.22f + ((i * 29) % 56) / 100f,
                        widthFrac = 0.54f,
                        rotationDeg = ((i * 19) % 28 - 14).toFloat(),
                        shape = when (i % 3) {
                            0 -> LayerShape.POLAROID
                            1 -> LayerShape.ROUNDED
                            else -> LayerShape.CIRCLE
                        }
                    )
                }
            }
        }

        layers.clear()
        layers.addAll(arranged)
        layers.addAll(textLayers)
        selectedLayerId = null
        updateLayerToolbar()
        storyView.invalidate()
        Toast.makeText(activity, "Arranged! You can still drag, resize & rotate each photo", Toast.LENGTH_SHORT).show()
    }

    private fun promptTextDialog(existing: StoryLayer?) {
        val input = EditText(activity).apply {
            setText(existing?.text ?: "")
            hint = "Write story text…"
            setPadding(dp(16), dp(12), dp(16), dp(12))
            maxLines = 2
        }
        AlertDialog.Builder(activity)
            .setTitle(if (existing == null) "Add Text Sticker" else "Edit Text")
            .setView(input)
            .setPositiveButton("Done") { _, _ ->
                val txt = input.text.toString().trim()
                if (txt.isEmpty()) return@setPositiveButton
                if (existing != null) {
                    existing.text = txt
                    selectedLayerId = existing.id
                } else {
                    val layer = StoryLayer(
                        isPhoto = false,
                        text = txt,
                        textStyle = TextStyleMode.PILL_DARK,
                        cx = 0.5f,
                        cy = 0.5f,
                        widthFrac = 0.62f
                    )
                    layers.add(layer)
                    selectedLayerId = layer.id
                }
                updateLayerToolbar()
                storyView.invalidate()
            }
            .setNeutralButton("Style") { _, _ ->
                val target = existing ?: return@setNeutralButton
                target.textStyle = TextStyleMode.values()[(target.textStyle.ordinal + 1) % TextStyleMode.values().size]
                storyView.invalidate()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun drawLayerOnCanvas(
        canvas: Canvas,
        layer: StoryLayer,
        bmp: Bitmap?,
        canvasW: Float,
        canvasH: Float,
        selected: Boolean
    ) {
        val outScale = canvasW / 1080f
        canvas.save()
        canvas.translate(layer.cx * canvasW, layer.cy * canvasH)
        canvas.rotate(layer.rotationDeg)
        canvas.scale(if (layer.flipX) -layer.scale else layer.scale, layer.scale)

        if (layer.isPhoto && bmp != null && !bmp.isRecycled) {
            val aspect = if (layer.shape == LayerShape.CIRCLE) 1f else (bmp.width.toFloat() / max(1, bmp.height))
            val w = layer.widthFrac * canvasW
            val h = w / aspect
            val rect = RectF(-w / 2f, -h / 2f, w / 2f, h / 2f)

            when (layer.shape) {
                LayerShape.POLAROID -> {
                    val pad = max(5f, w * 0.055f)
                    val bot = max(16f, w * 0.19f)
                    val card = RectF(rect.left - pad, rect.top - pad, rect.right + pad, rect.bottom + bot)
                    val cardPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.WHITE
                        setShadowLayer(32f * outScale, 0f, 12f * outScale, Color.parseColor("#66000000"))
                    }
                    canvas.drawRoundRect(card, 18f * outScale, 18f * outScale, cardPaint)
                    canvas.save()
                    val path = Path().apply { addRoundRect(rect, 8f * outScale, 8f * outScale, Path.Direction.CW) }
                    canvas.clipPath(path)
                    canvas.drawBitmap(bmp, null, rect, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
                    canvas.restore()
                }
                LayerShape.CIRCLE -> {
                    val r = w / 2f
                    val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.parseColor("#F5FFFFFF")
                        setShadowLayer(28f * outScale, 0f, 10f * outScale, Color.parseColor("#55000000"))
                    }
                    canvas.drawCircle(0f, 0f, r + 9f * outScale, ringPaint)
                    canvas.save()
                    val path = Path().apply { addCircle(0f, 0f, r, Path.Direction.CW) }
                    canvas.clipPath(path)
                    val cover = max(w / bmp.width, w / bmp.height)
                    val dw = bmp.width * cover
                    val dh = bmp.height * cover
                    val dst = RectF(-dw / 2f, -dh / 2f, dw / 2f, dh / 2f)
                    canvas.drawBitmap(bmp, null, dst, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
                    canvas.restore()
                }
                else -> {
                    val rad = if (layer.shape == LayerShape.ROUNDED) min(w, h) * 0.11f else 10f * outScale
                    val shPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.BLACK
                        setShadowLayer(28f * outScale, 0f, 10f * outScale, Color.parseColor("#55000000"))
                    }
                    canvas.drawRoundRect(rect, rad, rad, shPaint)
                    canvas.save()
                    val path = Path().apply { addRoundRect(rect, rad, rad, Path.Direction.CW) }
                    canvas.clipPath(path)
                    canvas.drawBitmap(bmp, null, rect, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
                    canvas.restore()
                }
            }

            if (selected) {
                val inv = if (layer.flipX) -1f else 1f
                canvas.scale(inv, 1f)
                val dashPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = dpF(1.6f) / layer.scale
                    color = Color.WHITE
                    pathEffect = DashPathEffect(floatArrayOf(dpF(5f) / layer.scale, dpF(4f) / layer.scale), 0f)
                }
                val selPad = if (layer.shape == LayerShape.POLAROID) max(5f, w * 0.055f) + dpF(4f) / layer.scale else dpF(5f) / layer.scale
                val selBot = if (layer.shape == LayerShape.POLAROID) max(16f, w * 0.19f) + dpF(4f) / layer.scale else dpF(5f) / layer.scale
                val selRect = RectF(rect.left - selPad, rect.top - selPad, rect.right + selPad, rect.bottom + selBot)
                canvas.drawRoundRect(selRect, dpF(8f) / layer.scale, dpF(8f) / layer.scale, dashPaint)

                // Corner Resize/Rotate Knob
                val knobR = dpF(10f) / layer.scale
                val knobFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#FF4D2A") }
                val knobStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = dpF(2f) / layer.scale
                    color = Color.WHITE
                }
                canvas.drawCircle(selRect.right, selRect.bottom, knobR, knobFill)
                canvas.drawCircle(selRect.right, selRect.bottom, knobR, knobStroke)
            }
        } else if (!layer.isPhoto && layer.text.isNotBlank()) {
            val fontSize = canvasW * 0.056f
            val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                textSize = fontSize
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                textAlign = Paint.Align.CENTER
                color = if (layer.textStyle == TextStyleMode.PILL_LIGHT) Color.parseColor("#09090B") else Color.WHITE
            }
            val tw = textPaint.measureText(layer.text)
            val px = 38f * outScale
            val py = 20f * outScale
            val pill = RectF(-tw / 2f - px, -fontSize / 2f - py, tw / 2f + px, fontSize / 2f + py)

            if (layer.textStyle != TextStyleMode.CLEAN) {
                val pillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = when (layer.textStyle) {
                        TextStyleMode.PILL_LIGHT -> Color.parseColor("#EBFFFFFF")
                        TextStyleMode.VERMILION -> Color.parseColor("#FF4D2A")
                        else -> Color.parseColor("#CC0A0C12")
                    }
                }
                canvas.drawRoundRect(pill, 28f * outScale, 28f * outScale, pillPaint)
            } else {
                textPaint.setShadowLayer(20f * outScale, 0f, 4f * outScale, Color.parseColor("#BB000000"))
            }
            val fm = textPaint.fontMetrics
            val baseline = -(fm.ascent + fm.descent) / 2f
            canvas.drawText(layer.text, 0f, baseline, textPaint)

            if (selected) {
                val dashPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = dpF(1.5f) / layer.scale
                    color = Color.WHITE
                    pathEffect = DashPathEffect(floatArrayOf(dpF(5f) / layer.scale, dpF(4f) / layer.scale), 0f)
                }
                val sr = RectF(pill.left - dpF(4f) / layer.scale, pill.top - dpF(4f) / layer.scale, pill.right + dpF(4f) / layer.scale, pill.bottom + dpF(4f) / layer.scale)
                canvas.drawRoundRect(sr, dpF(8f) / layer.scale, dpF(8f) / layer.scale, dashPaint)
            }
        }
        canvas.restore()
    }

    private inner class StoryCanvasView(context: Context) : View(context) {
        private var snapX = false
        private var snapY = false
        private var dragging = false
        private var overTrash = false

        private var activeLayer: StoryLayer? = null
        private var mode = 0 // 0=none, 1=move, 2=cornerResizeRotate, 3=twoFinger
        private var lastX = 0f
        private var lastY = 0f
        private var startDist = 1f
        private var startAngle = 0f
        private var origScale = 1f
        private var origRot = 0f
        private var lastMidX = 0f
        private var lastMidY = 0f

        init {
            setLayerType(LAYER_TYPE_SOFTWARE, null) // crisp drop shadows on every photo card
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0 || h <= 0) return

            // Background gradient
            val theme = bgThemes[currentBgIndex]
            val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                shader = LinearGradient(
                    0f, 0f, w, h,
                    theme.startColor, theme.endColor,
                    Shader.TileMode.CLAMP
                )
            }
            val bgRect = RectF(0f, 0f, w, h)
            canvas.drawRoundRect(bgRect, dpF(20f), dpF(20f), bgPaint)

            if (layers.isEmpty()) {
                val hintPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = if (theme.lightText) Color.parseColor("#B8FFFFFF") else Color.parseColor("#AA0F172A")
                    textSize = dpF(13.5f)
                    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                    textAlign = Paint.Align.CENTER
                }
                val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = if (theme.lightText) Color.parseColor("#78FFFFFF") else Color.parseColor("#770F172A")
                    textSize = dpF(10.5f)
                    textAlign = Paint.Align.CENTER
                }
                canvas.drawText("Tap + Add to place photos", w / 2f, h / 2f - dpF(6f), hintPaint)
                canvas.drawText("Drag · Pinch · Twist freely", w / 2f, h / 2f + dpF(14f), subPaint)
            }

            layers.forEach { layer ->
                val bmp = if (layer.isPhoto && layer.uri != null) previewCache[layer.uri.toString()] else null
                drawLayerOnCanvas(canvas, layer, bmp, w, h, layer.id == selectedLayerId)
            }

            // Center Snap Guides
            val guidePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.parseColor("#E6FF4D2A")
                strokeWidth = dpF(1.5f)
            }
            if (snapX) canvas.drawLine(w / 2f, 0f, w / 2f, h, guidePaint)
            if (snapY) canvas.drawLine(0f, h / 2f, w, h / 2f, guidePaint)

            // Drag-to-Delete Pill
            if (dragging) {
                val pillW = dpF(if (overTrash) 146f else 130f)
                val pillH = dpF(32f)
                val py = h - dpF(14f)
                val pillRect = RectF(w / 2f - pillW / 2f, py - pillH, w / 2f + pillW / 2f, py)
                val pillBg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = if (overTrash) Color.parseColor("#E11D48") else Color.parseColor("#B8000000")
                }
                canvas.drawRoundRect(pillRect, dpF(99f), dpF(99f), pillBg)
                val tp = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = Color.WHITE
                    textSize = dpF(11f)
                    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                    textAlign = Paint.Align.CENTER
                }
                val fm = tp.fontMetrics
                canvas.drawText(
                    if (overTrash) "Release to delete" else "Drop to delete",
                    pillRect.centerX(),
                    pillRect.centerY() - (fm.ascent + fm.descent) / 2f,
                    tp
                )
            }

            // Subtle outer rim
            val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = dpF(1f)
                color = Color.parseColor("#33FFFFFF")
            }
            canvas.drawRoundRect(bgRect, dpF(20f), dpF(20f), rim)
        }

        private fun hitTestLayer(px: Float, py: Float): StoryLayer? {
            val w = width.toFloat()
            val h = height.toFloat()
            for (i in layers.indices.reversed()) {
                val l = layers[i]
                val dx = px - l.cx * w
                val dy = py - l.cy * h
                val rad = -l.rotationDeg * PI / 180.0
                val lx = (dx * cos(rad) - dy * sin(rad)).toFloat() / l.scale
                val ly = (dx * sin(rad) + dy * cos(rad)).toFloat() / l.scale
                if (l.isPhoto) {
                    val lw = l.widthFrac * w
                    val lh = lw / (if (l.shape == LayerShape.CIRCLE) 1f else l.aspect)
                    if (abs(lx) <= lw / 2f + dpF(16f) && abs(ly) <= lh / 2f + dpF(20f)) {
                        return l
                    }
                } else {
                    if (abs(lx) <= w * 0.34f && abs(ly) <= dpF(28f)) {
                        return l
                    }
                }
            }
            return null
        }

        private fun isOnCornerKnob(l: StoryLayer, px: Float, py: Float): Boolean {
            if (!l.isPhoto) return false
            val w = width.toFloat()
            val h = height.toFloat()
            val lw = l.widthFrac * w
            val lh = lw / (if (l.shape == LayerShape.CIRCLE) 1f else l.aspect)
            val pad = if (l.shape == LayerShape.POLAROID) max(5f, lw * 0.055f) + dpF(4f) / l.scale else dpF(5f) / l.scale
            val bot = if (l.shape == LayerShape.POLAROID) max(16f, lw * 0.19f) + dpF(4f) / l.scale else dpF(5f) / l.scale
            val kxLocal = (lw / 2f + pad) * l.scale
            val kyLocal = (lh / 2f + bot) * l.scale
            val rad = l.rotationDeg * PI / 180.0
            val kx = l.cx * w + (kxLocal * cos(rad) - kyLocal * sin(rad)).toFloat()
            val ky = l.cy * h + (kxLocal * sin(rad) + kyLocal * cos(rad)).toFloat()
            return hypot(px - kx, py - ky) <= dpF(28f)
        }

        override fun onTouchEvent(event: MotionEvent): Boolean {
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0 || h <= 0) return false

            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    val x = event.x
                    val y = event.y
                    val currentSel = selectedLayer()
                    if (currentSel != null && isOnCornerKnob(currentSel, x, y)) {
                        activeLayer = currentSel
                        mode = 2
                        val cxPx = currentSel.cx * w
                        val cyPx = currentSel.cy * h
                        startDist = max(14f, hypot(x - cxPx, y - cyPx))
                        startAngle = atan2(y - cyPx, x - cxPx)
                        origScale = currentSel.scale
                        origRot = currentSel.rotationDeg
                        invalidate()
                        return true
                    }
                    val hit = hitTestLayer(x, y)
                    if (hit != null) {
                        selectedLayerId = hit.id
                        activeLayer = hit
                        layers.remove(hit)
                        layers.add(hit)
                        mode = 1
                        dragging = true
                        lastX = x
                        lastY = y
                        updateLayerToolbar()
                    } else if (layers.isEmpty()) {
                        onPickImages()
                    } else {
                        selectedLayerId = null
                        activeLayer = null
                        mode = 0
                        updateLayerToolbar()
                    }
                    invalidate()
                    return true
                }

                MotionEvent.ACTION_POINTER_DOWN -> {
                    val target = activeLayer ?: selectedLayer()
                    if (target != null && event.pointerCount >= 2) {
                        activeLayer = target
                        mode = 3
                        dragging = false
                        val dx = event.getX(1) - event.getX(0)
                        val dy = event.getY(1) - event.getY(0)
                        startDist = max(14f, hypot(dx, dy))
                        startAngle = atan2(dy, dx)
                        origScale = target.scale
                        origRot = target.rotationDeg
                        lastMidX = (event.getX(0) + event.getX(1)) / 2f
                        lastMidY = (event.getY(0) + event.getY(1)) / 2f
                    }
                    return true
                }

                MotionEvent.ACTION_MOVE -> {
                    val target = activeLayer ?: return true
                    when (mode) {
                        1 -> {
                            target.cx += (event.x - lastX) / w
                            target.cy += (event.y - lastY) / h
                            lastX = event.x
                            lastY = event.y
                            snapX = abs(target.cx - 0.5f) < 0.03f
                            snapY = abs(target.cy - 0.5f) < 0.025f
                            if (snapX) target.cx = 0.5f
                            if (snapY) target.cy = 0.5f
                            overTrash = event.y > h - dpF(42f)
                            invalidate()
                        }
                        2 -> {
                            val cxPx = target.cx * w
                            val cyPx = target.cy * h
                            val dist = max(14f, hypot(event.x - cxPx, event.y - cyPx))
                            val angle = atan2(event.y - cyPx, event.x - cxPx)
                            target.scale = (origScale * (dist / startDist)).coerceIn(0.22f, 5.5f)
                            var deg = origRot + ((angle - startAngle) * 180f / PI.toFloat())
                            for (snap in floatArrayOf(-180f, -90f, 0f, 90f, 180f)) {
                                if (abs(deg - snap) < 4f) deg = snap
                            }
                            target.rotationDeg = deg
                            invalidate()
                        }
                        3 -> if (event.pointerCount >= 2) {
                            val dx = event.getX(1) - event.getX(0)
                            val dy = event.getY(1) - event.getY(0)
                            val dist = max(14f, hypot(dx, dy))
                            val angle = atan2(dy, dx)
                            val midX = (event.getX(0) + event.getX(1)) / 2f
                            val midY = (event.getY(0) + event.getY(1)) / 2f
                            target.scale = (origScale * (dist / startDist)).coerceIn(0.22f, 5.5f)
                            var deg = origRot + ((angle - startAngle) * 180f / PI.toFloat())
                            for (snap in floatArrayOf(-180f, -90f, 0f, 90f, 180f)) {
                                if (abs(deg - snap) < 4f) deg = snap
                            }
                            target.rotationDeg = deg
                            target.cx += (midX - lastMidX) / w
                            target.cy += (midY - lastMidY) / h
                            lastMidX = midX
                            lastMidY = midY
                            invalidate()
                        }
                    }
                    return true
                }

                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (mode == 1 && overTrash && activeLayer != null) {
                        layers.remove(activeLayer)
                        selectedLayerId = null
                        updateLayerToolbar()
                        Toast.makeText(activity, "Removed from story", Toast.LENGTH_SHORT).show()
                    }
                    dragging = false
                    overTrash = false
                    snapX = false
                    snapY = false
                    mode = 0
                    invalidate()
                    return true
                }
            }
            return super.onTouchEvent(event)
        }
    }

    private fun exportFullHdStory() {
        if (isExporting) return
        if (layers.isEmpty()) {
            Toast.makeText(activity, "Add at least one photo first!", Toast.LENGTH_SHORT).show()
            return
        }
        isExporting = true
        btnDownload.text = "Saving…"
        btnDownload.isEnabled = false

        val theme = bgThemes[currentBgIndex]
        val snapshot = layers.map {
            StoryLayer(
                id = it.id,
                isPhoto = it.isPhoto,
                uri = it.uri,
                aspect = it.aspect,
                text = it.text,
                textStyle = it.textStyle,
                cx = it.cx,
                cy = it.cy,
                widthFrac = it.widthFrac,
                scale = it.scale,
                rotationDeg = it.rotationDeg,
                flipX = it.flipX,
                shape = it.shape
            )
        }

        Thread {
            try {
                val outW = 1080
                val outH = 1920
                val outBmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(outBmp)

                val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = LinearGradient(
                        0f, 0f, outW.toFloat(), outH.toFloat(),
                        theme.startColor, theme.endColor,
                        Shader.TileMode.CLAMP
                    )
                }
                canvas.drawRect(0f, 0f, outW.toFloat(), outH.toFloat(), bgPaint)

                snapshot.forEach { layer ->
                    if (layer.isPhoto && layer.uri != null) {
                        val hiRes = decodeSampledBitmap(layer.uri, 2048)
                        drawLayerOnCanvas(canvas, layer, hiRes, outW.toFloat(), outH.toFloat(), false)
                        hiRes?.recycle()
                    } else if (!layer.isPhoto) {
                        drawLayerOnCanvas(canvas, layer, null, outW.toFloat(), outH.toFloat(), false)
                    }
                }

                val savedName = saveBitmapToGallery(outBmp)
                outBmp.recycle()

                activity.runOnUiThread {
                    isExporting = false
                    btnDownload.text = "Save HD"
                    btnDownload.isEnabled = true
                    Toast.makeText(activity, "Saved 1080×1920 HD: $savedName", Toast.LENGTH_LONG).show()
                }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    isExporting = false
                    btnDownload.text = "Save HD"
                    btnDownload.isEnabled = true
                    Toast.makeText(activity, "Save failed: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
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
