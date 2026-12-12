package org.zhiyu.study

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

private const val FILES_MODULE_NAME = "NativeZhiyuFiles"
private const val FILES_ROOT = "zhiyu-files"
private const val SOURCES_DIR = "sources"
private const val COVERS_DIR = "covers"
private const val THUMB_PREFIX = "thumb:"
private const val EXTRA_PREFIX = "extra:"

class FilesPackage : BaseReactPackage() {
  override fun getModule(name: String, context: ReactApplicationContext): NativeModule? =
    if (name == FILES_MODULE_NAME) FilesModule(context) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(FILES_MODULE_NAME to ReactModuleInfo(FILES_MODULE_NAME, FilesModule::class.java.name, false, false, false, true))
  }
}

private class FilesModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = FILES_MODULE_NAME

  private fun filesRoot(): File = File(reactApplicationContext.filesDir, FILES_ROOT)

  @ReactMethod
  fun getDatabaseSizeBytes(dbFilename: String, promise: Promise) {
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

  @ReactMethod
  fun listFiles(promise: Promise) {
    try {
      val root = filesRoot()
      val array = JSONArray()
      if (root.exists() && root.isDirectory) {
        root.listFiles()?.forEach { entry ->
          when {
            entry.isFile -> {
              array.put(JSONObject().put("key", "$EXTRA_PREFIX${entry.name}").put("size", entry.length()))
            }
            entry.isDirectory && entry.name == SOURCES_DIR -> {
              entry.listFiles()?.filter { it.isFile }?.forEach { file ->
                array.put(JSONObject().put("key", file.name).put("size", file.length()))
              }
            }
            entry.isDirectory && entry.name == COVERS_DIR -> {
              entry.listFiles()?.filter { it.isFile }?.forEach { file ->
                array.put(JSONObject().put("key", "$THUMB_PREFIX${file.name}").put("size", file.length()))
              }
            }
          }
        }
      }
      promise.resolve(array.toString())
    } catch (e: Exception) {
      promise.reject("LIST_FILES_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun deleteFiles(keysJson: String, promise: Promise) {
    try {
      val root = filesRoot()
      val keys = JSONArray(keysJson)
      for (i in 0 until keys.length()) {
        val key = keys.optString(i, "")
        if (key.isEmpty()) continue
        val target = when {
          key.startsWith(THUMB_PREFIX) -> File(File(root, COVERS_DIR), key.removePrefix(THUMB_PREFIX))
          key.startsWith(EXTRA_PREFIX) -> File(root, key.removePrefix(EXTRA_PREFIX))
          else -> File(File(root, SOURCES_DIR), key)
        }
        if (target.exists() && target.isFile) {
          target.delete()
        }
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("DELETE_FILES_ERROR", e.message, e)
    }
  }
}
