package org.zhiyu.study

import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    window.setBackgroundDrawable(ColorDrawable(startupBackground(this)))
    super.onCreate(savedInstanceState)
  }





  override fun getMainComponentName(): String = "Zhiyu"





  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
