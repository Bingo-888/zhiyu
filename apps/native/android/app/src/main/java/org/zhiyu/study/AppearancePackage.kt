package org.zhiyu.study

import android.content.Context
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

private const val MODULE_NAME = "NativeZhiyuAppearance"

class AppearancePackage : BaseReactPackage() {
  override fun getModule(name: String, context: ReactApplicationContext): NativeModule? =
    if (name == MODULE_NAME) AppearanceModule(context) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(MODULE_NAME to ReactModuleInfo(MODULE_NAME, AppearanceModule::class.java.name, false, false, false, true))
  }
}

private class AppearanceModule(context: ReactApplicationContext) : NativeZhiyuAppearanceSpec(context) {
  private val preferences = context.getSharedPreferences("appearance", Context.MODE_PRIVATE)

  override fun getName() = MODULE_NAME

  override fun getAppearance(): String = preferences.getString("value", "") ?: ""

  override fun setAppearance(value: String): Boolean =
    preferences.edit().putString("value", value).commit()
}
