package org.zhiyu.study

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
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
