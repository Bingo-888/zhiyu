package org.zhiyu.study

import android.content.Context
import android.content.res.Configuration
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import org.json.JSONObject

private const val MODULE_NAME = "NativeZhiyuAppearance"

internal fun appearancePreferences(context: Context) =
  context.getSharedPreferences("appearance", Context.MODE_PRIVATE)

private fun usesDarkTheme(context: Context): Boolean =
  (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

internal fun startupBackground(context: Context): Int {
  val saved = runCatching { JSONObject(appearancePreferences(context).getString("value", "") ?: "") }.getOrNull()
  val dark = when (saved?.optString("theme")) {
    "light" -> false
    "dark" -> true
    else -> usesDarkTheme(context)
  }
  return when (saved?.optString("style")) {
    "winui" -> if (dark) 0xff202020.toInt() else 0xfff3f3f3.toInt()
    else -> if (dark) 0xff101510.toInt() else 0xfff5fbf5.toInt()
  }
}

class AppearancePackage : BaseReactPackage() {
  override fun getModule(name: String, context: ReactApplicationContext): NativeModule? =
    if (name == MODULE_NAME) AppearanceModule(context) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(MODULE_NAME to ReactModuleInfo(MODULE_NAME, AppearanceModule::class.java.name, false, false, false, true))
  }
}

private class AppearanceModule(context: ReactApplicationContext) : NativeZhiyuAppearanceSpec(context) {
  private val preferences = appearancePreferences(context)

  override fun getName() = MODULE_NAME

  override fun getAppearance(): String = preferences.getString("value", "") ?: ""

  override fun setAppearance(value: String): Boolean =
    preferences.edit().putString("value", value).commit()

  override fun getSystemTheme(): String = if (usesDarkTheme(reactApplicationContext)) "dark" else "light"
}
