package org.zhiyu.study

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import android.graphics.*
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.IOException

private const val FILES_MODULE_NAME = "NativeZhiyuFiles"
private const val FILES_ROOT = "zhiyu-files"
private const val SOURCES_DIR = "sources"
private const val COVERS_DIR = "covers"
private const val THUMB_PREFIX = "thumb:"
private const val EXTRA_PREFIX = "extra:"

class FilesPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == FILES_MODULE_NAME) FilesModule(reactContext) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(FILES_MODULE_NAME to ReactModuleInfo(FILES_MODULE_NAME, FilesModule::class.java.name, false, false, false, true))
  }
}

private class FilesModule(context: ReactApplicationContext) : NativeZhiyuFilesSpec(context) {
  override fun getName() = FILES_MODULE_NAME

  private fun filesRoot(): File = File(reactApplicationContext.filesDir, FILES_ROOT)
  private fun ankiTempDir(): File = File(reactApplicationContext.cacheDir, "anki-temp").apply { mkdirs() }
  private data class PendingSelection(
    val requestCode: Int,
    val target: File,
    val promise: Promise,
    val multiple: Boolean = false,
    val stageBase: String = "",
  )

  private val worker = java.util.concurrent.Executors.newSingleThreadExecutor()
  private var selection: PendingSelection? = null

  init {
    context.addActivityEventListener(object : com.facebook.react.bridge.BaseActivityEventListener() {
      override fun onActivityResult(activity: android.app.Activity, requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        if (requestCode !in 4501..4504) return
        val pending = selection ?: return
        if (pending.requestCode != requestCode) return
        selection = null
        val file = pending.target
        val promise = pending.promise
        if (pending.multiple && requestCode == 4501) {
          if (resultCode != android.app.Activity.RESULT_OK) {
            promise.resolve("")
            return
          }
          val uris = mutableListOf<android.net.Uri>()
          val clip = data?.clipData
          if (clip != null && clip.itemCount > 0) {
            for (index in 0 until clip.itemCount) {
              val uri = clip.getItemAt(index).uri
              if (uri != null) uris.add(uri)
            }
          } else {
            val uri = data?.data
            if (uri != null) uris.add(uri)
          }
          if (uris.isEmpty()) {
            promise.resolve("")
            return
          }
          worker.execute {
            try {
              val resolver = context.contentResolver
              val items = org.json.JSONArray()
              uris.forEachIndexed { index, uri ->
                val stage = "${pending.stageBase}-$index"
                val staged = File(ankiTempDir(), stage)
                val column = android.provider.OpenableColumns.DISPLAY_NAME
                val name = resolver.query(uri, arrayOf(column), null, null, null)?.use {
                  if (it.moveToFirst()) it.getString(0) else null
                } ?: uri.lastPathSegment ?: "material-$index"
                requireNotNull(resolver.openInputStream(uri)).use { input ->
                  staged.outputStream().use { output -> input.copyTo(output) }
                }
                File(ankiTempDir(), "$stage.json").writeText(name)
                items.put(
                  JSONObject()
                    .put("filename", name)
                    .put("size", staged.length())
                    .put("stage", stage)
                )
              }
              promise.resolve(items.toString())
            } catch (e: Exception) {
              promise.reject("IMPORT", "无法读取所选资料", e)
            }
          }
          return
        }
        val uri = data?.data
        if (uri == null || resultCode != android.app.Activity.RESULT_OK) {
          promise.resolve("")
          return
        }
        worker.execute {
          try {
            val resolver = context.contentResolver
            if (requestCode == 4503 || requestCode == 4504) {
              requireNotNull(resolver.openOutputStream(uri)).use { output ->
                file.inputStream().use { input -> input.copyTo(output) }
              }
              file.delete()
              promise.resolve("saved")
              return@execute
            }
            val column = android.provider.OpenableColumns.DISPLAY_NAME
            val name = resolver.query(uri, arrayOf(column), null, null, null)?.use {
              if (it.moveToFirst()) it.getString(0) else null
            } ?: uri.lastPathSegment ?: "anki-import"
            requireNotNull(resolver.openInputStream(uri)).use { input ->
              file.outputStream().use { output -> input.copyTo(output) }
            }
            promise.resolve(JSONObject().put("filename", name).put("size", file.length()).toString())
          } catch (e: Exception) {
            promise.reject("IMPORT", "无法读写文件", e)
          }
        }
      }
    })
  }

  override fun material(op: String, id: String, argument: String, promise: Promise) {
    if (!id.matches(Regex("[a-zA-Z0-9_-]+"))) {
      promise.reject("ID", "资料标识无效")
      return
    }
    val source = File(File(filesRoot(), SOURCES_DIR).apply { mkdirs() }, id)
    val cover = File(File(filesRoot(), COVERS_DIR).apply { mkdirs() }, id)
    val temp = File(ankiTempDir(), id)
    if (op == "pick" || op == "pickAnki" || op == "pickTemp" || op == "saveAnki" || op == "saveFile") {
      reactApplicationContext.runOnUiQueueThread {
        if (selection != null) {
          promise.reject("BUSY", "正在处理文件选择")
          return@runOnUiQueueThread
        }
        try {
          val reqCode = when (op) {
            "pickAnki", "pickTemp" -> 4502
            "saveAnki" -> 4503
            "saveFile" -> 4504
            else -> 4501
          }
          val multiple = op == "pick" && argument == "multiple"
          selection = PendingSelection(
            reqCode,
            if (op == "pick") source else temp,
            promise,
            multiple,
            if (multiple) id else "",
          )
          val intent = if (op == "saveAnki" || op == "saveFile") {
            val isApkg = op == "saveAnki" && argument.endsWith(".apkg", ignoreCase = true)
            android.content.Intent(android.content.Intent.ACTION_CREATE_DOCUMENT)
              .addCategory(android.content.Intent.CATEGORY_OPENABLE)
              .setType(
                when {
                  op == "saveFile" -> "text/plain"
                  isApkg -> "application/zip"
                  else -> "text/tab-separated-values"
                }
              )
              .putExtra(
                android.content.Intent.EXTRA_TITLE,
                argument.ifEmpty { if (op == "saveFile") "zhiyu-export.txt" else "zhiyu-export.apkg" }
              )
          } else {
            android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT)
              .addCategory(android.content.Intent.CATEGORY_OPENABLE)
              .setType("*/*")
              .putExtra(android.content.Intent.EXTRA_ALLOW_MULTIPLE, multiple)
          }
          requireNotNull(reactApplicationContext.currentActivity).startActivityForResult(intent, reqCode)
        } catch (e: Exception) {
          selection = null
          promise.reject("PICK", "无法选择文件", e)
        }
      }
      return
    }
    worker.execute {
      try {
        when (op) {
          "copyPicked" -> {
            require(argument.matches(Regex("[a-zA-Z0-9_-]+")))
            val staged = File(ankiTempDir(), argument)
            val metadata = File(ankiTempDir(), "$argument.json")
            require(staged.isFile && metadata.isFile)
            val filename = metadata.readText()
            staged.copyTo(source, overwrite = true)
            promise.resolve(JSONObject().put("filename", filename).put("size", source.length()).toString())
          }
          "read", "readTemp" -> {
            val target = if (op == "readTemp") temp else source
            val fields = argument.split(",")
            val length = fields[1].toInt()
            require(length in 1..8388608)
            val bytes = ByteArray(length)
            java.io.RandomAccessFile(target, "r").use {
              it.seek(fields[0].toLong())
              it.readFully(bytes)
            }
            promise.resolve(Base64.encodeToString(bytes, Base64.NO_WRAP))
          }
          "writeTemp" -> {
            val append = argument.startsWith("append:")
            val payload = if (append) argument.removePrefix("append:") else argument
            val bytes = if (payload.isEmpty()) ByteArray(0) else Base64.decode(payload, Base64.DEFAULT)
            java.io.FileOutputStream(temp, append).use { it.write(bytes) }
            promise.resolve("ok")
          }
          "tempSize" -> promise.resolve(if (temp.isFile) temp.length().toString() else "0")
          "deleteTemp" -> {
            for (suffix in listOf("", "-wal", "-shm")) {
              File(ankiTempDir(), "$id$suffix").delete()
            }
            File(ankiTempDir(), "$id.json").delete()
            promise.resolve("ok")
          }
          "tempDbPath" -> promise.resolve(temp.absolutePath)
          "thumbnail" -> promise.resolve("data:image/jpeg;base64," + Base64.encodeToString(cover.readBytes(), Base64.NO_WRAP))
          "path" -> {
            require(source.isFile) { "资料文件不存在" }
            promise.resolve("file://" + source.absolutePath)
          }
          "tempPath" -> {
            require(temp.isFile) { "临时文件不存在" }
            promise.resolve("file://" + temp.absolutePath)
          }
          else -> promise.resolve(render(source, cover, op, argument))
        }
      } catch (e: Exception) {
        promise.reject("COVER", "无法读取资料或临时文件", e)
      }
    }
  }

  private fun render(source: File, cover: File, kind: String, image: String): String {
    val meta = JSONObject()
    val w = if (kind == "video") 640 else 480
    val h = if (kind == "video") 360 else 720
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(if (kind == "video") Color.BLACK else Color.WHITE)
    fun fit(width: Int, height: Int) = Matrix().apply {
      setRectToRect(RectF(0f, 0f, width.toFloat(), height.toFloat()), RectF(0f, 0f, w.toFloat(), h.toFloat()), Matrix.ScaleToFit.CENTER)
    }
    if (kind == "pdf") {
      val fd = android.os.ParcelFileDescriptor.open(source, android.os.ParcelFileDescriptor.MODE_READ_ONLY)
      android.graphics.pdf.PdfRenderer(fd).use { pdf ->
        meta.put("pages", pdf.pageCount)
        pdf.openPage(0).use { page ->
          page.render(bitmap, null, fit(page.width, page.height), android.graphics.pdf.PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        }
      }
    } else {
      val frame = if (kind == "video") {
        val media = android.media.MediaMetadataRetriever()
        try {
          media.setDataSource(source.path)
          meta.put("duration", media.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDouble()?.div(1000))
          media.frameAtTime
        } finally { media.release() }
      } else {
        val bytes = Base64.decode(image, Base64.DEFAULT)
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
        opts.inJustDecodeBounds = false
        opts.inSampleSize = maxOf(1, opts.outWidth / w, opts.outHeight / h)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
      }
      requireNotNull(frame)
      canvas.drawBitmap(frame, fit(frame.width, frame.height), Paint(Paint.FILTER_BITMAP_FLAG))
      frame.recycle()
    }
    cover.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it)) }
    bitmap.recycle()
    return meta.put("bytes", cover.length()).toString()
  }

  override fun getDatabaseSizeBytes(dbFilename: String, promise: Promise) {
    try {
      val mainDb = reactApplicationContext.getDatabasePath(dbFilename)
      val candidates = listOf(
        mainDb,
        File("${mainDb.absolutePath}-wal"),
        File("${mainDb.absolutePath}-shm"),
      )
      val total = candidates.filter { it.exists() && it.isFile }.sumOf { it.length() }
      promise.resolve(total.toDouble())
    } catch (e: Exception) {
      promise.reject("DB_SIZE_ERROR", e.message, e)
    }
  }

  override fun listFiles(promise: Promise) {
    try {
      val root = filesRoot()
      val result = Arguments.createArray()
      fun pushEntry(key: String, size: Long) {
        val map = Arguments.createMap()
        map.putString("key", key)
        map.putDouble("size", size.toDouble())
        result.pushMap(map)
      }
      if (root.exists() && root.isDirectory) {
        root.listFiles()?.forEach { entry ->
          when {
            entry.isFile -> pushEntry("$EXTRA_PREFIX${entry.name}", entry.length())
            entry.isDirectory && entry.name == SOURCES_DIR -> {
              entry.listFiles()?.filter { it.isFile }?.forEach { file ->
                pushEntry(file.name, file.length())
              }
            }
            entry.isDirectory && entry.name == COVERS_DIR -> {
              entry.listFiles()?.filter { it.isFile }?.forEach { file ->
                pushEntry("$THUMB_PREFIX${file.name}", file.length())
              }
            }
          }
        }
      }
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("LIST_FILES_ERROR", e.message, e)
    }
  }

  override fun deleteFiles(keys: ReadableArray, promise: Promise) {
    try {
      val root = filesRoot()
      for (i in 0 until keys.size()) {
        val key = keys.getString(i) ?: continue
        if (key.isEmpty()) continue
        val target = when {
          key.startsWith(THUMB_PREFIX) -> File(File(root, COVERS_DIR), key.removePrefix(THUMB_PREFIX))
          key.startsWith(EXTRA_PREFIX) -> File(root, key.removePrefix(EXTRA_PREFIX))
          else -> File(File(root, SOURCES_DIR), key)
        }
        if (target.exists() && target.isFile && !target.delete()) {
          throw IOException("无法删除本地文件：${target.name}")
        }
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("DELETE_FILES_ERROR", e.message, e)
    }
  }
}
