// Zhiyu.cpp : Defines the entry point for the application.
//

#include "pch.h"
#include "Zhiyu.h"

#include "AutolinkedNativeModules.g.h"

#include "NativeModules.h"
#include <string>
#include "Materials.h"
#include "ReaderWindow.h"
#include <string_view>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.UI.ViewManagement.h>

#pragma comment(lib, "advapi32.lib")

extern "C" char *zhiyu_request(const char *input);
extern "C" void zhiyu_free(char *response);

REACT_MODULE(ZhiyuStorage, L"NativeZhiyuStorage")
struct ZhiyuStorage {
  REACT_METHOD(material)
  void material(std::string op, std::string id, std::string argument,
      winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept {
    materials::perform(std::move(op), std::move(id), std::move(argument), std::move(result));
  }

  REACT_METHOD(request)
  void request(std::string input, winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept {
    execute(std::move(input), std::move(result));
  }

 private:
  static winrt::fire_and_forget execute(
      std::string input, winrt::Microsoft::ReactNative::ReactPromise<std::string> result) {
    co_await winrt::resume_background();
    std::unique_ptr<char, decltype(&zhiyu_free)> response(zhiyu_request(input.c_str()), zhiyu_free);
    result.Resolve(std::string(response.get()));
  }
};

namespace {
constexpr wchar_t appearanceKey[] = L"Software\\Zhiyu";
constexpr wchar_t appearanceValue[] = L"Appearance";
using winrt::Windows::UI::ViewManagement::UIColorType;
using winrt::Windows::UI::ViewManagement::UISettings;

std::wstring readAppearance() {
  wchar_t value[512]{};
  DWORD size = sizeof(value);
  if (RegGetValueW(HKEY_CURRENT_USER, appearanceKey, appearanceValue, RRF_RT_REG_SZ, nullptr, value, &size) != ERROR_SUCCESS) {
    return {};
  }
  return value;
}

bool usesDarkTheme(UISettings const &settings) {
  const auto color = settings.GetColorValue(UIColorType::Foreground);
  return (2 * color.R + 5 * color.G + color.B) > 8 * 128;
}

winrt::Windows::UI::Color startupBackground() {
  using namespace winrt::Windows::Data::Json;
  JsonObject saved{nullptr};
  const auto value = readAppearance();
  JsonObject::TryParse(value, saved);
  const auto readOption = [&](winrt::hstring const &key) -> winrt::hstring {
    if (!saved || !saved.HasKey(key)) return {};
    const auto option = saved.GetNamedValue(key);
    return option.ValueType() == JsonValueType::String ? option.GetString() : winrt::hstring{};
  };
  const auto theme = readOption(L"theme");
  const bool dark = theme == L"dark" || (theme != L"light" && usesDarkTheme(UISettings()));
  const bool md3 = readOption(L"style") == L"md3";
  using winrt::Windows::UI::Color;
  if (md3) return dark ? Color{255, 0x10, 0x15, 0x10} : Color{255, 0xf5, 0xfb, 0xf5};
  return dark ? Color{255, 0x20, 0x20, 0x20} : Color{255, 0xf3, 0xf3, 0xf3};
}
}

REACT_MODULE(ZhiyuAppearance, L"NativeZhiyuAppearance")
struct ZhiyuAppearance {
  REACT_INIT(initialize)
  void initialize(winrt::Microsoft::ReactNative::ReactContext const &context) noexcept {
    colorChange_ = uiSettings_.ColorValuesChanged(winrt::auto_revoke, [context](auto const &, auto const &) noexcept {
      context.EmitJSEvent(L"RCTDeviceEventEmitter", L"zhiyuSystemThemeChanged");
    });
  }

  REACT_SYNC_METHOD(getAppearance)
  std::string getAppearance() noexcept {
    return winrt::to_string(std::wstring_view{readAppearance()});
  }

  REACT_SYNC_METHOD(setAppearance)
  bool setAppearance(std::string value) noexcept {
    const auto encoded = winrt::to_hstring(value);
    const auto size = static_cast<DWORD>((encoded.size() + 1) * sizeof(wchar_t));
    return RegSetKeyValueW(HKEY_CURRENT_USER, appearanceKey, appearanceValue, REG_SZ, encoded.c_str(), size) == ERROR_SUCCESS;
  }

  REACT_SYNC_METHOD(getSystemTheme)
  std::string getSystemTheme() noexcept {
    return usesDarkTheme(uiSettings_) ? "dark" : "light";
  }

 private:
  UISettings uiSettings_;
  UISettings::ColorValuesChanged_revoker colorChange_;
};

REACT_MODULE(ZhiyuReader, L"NativeZhiyuReader")
struct ZhiyuReader {
  REACT_INIT(initialize)
  void initialize(winrt::Microsoft::ReactNative::ReactContext const &context) noexcept {
    context_ = context;
  }

  REACT_METHOD(openWindow)
  void openWindow(std::string title, std::string uri,
      winrt::Microsoft::ReactNative::ReactPromise<bool> result) noexcept {
    if (!context_) {
      result.Resolve(false);
      return;
    }
    auto ctx = context_;
    ctx.UIDispatcher().Post([ctx, title = std::move(title), uri = std::move(uri), result]() mutable {
      try {
        bool ok = reader_window::openOrNavigate(ctx, winrt::to_hstring(title).c_str(), winrt::to_hstring(uri));
        result.Resolve(ok);
      } catch (...) {
        result.Resolve(false);
      }
    });
  }

  REACT_METHOD(postMessage)
  void postMessage(std::string payload) noexcept {
    if (!context_) return;
    context_.UIDispatcher().Post([payload = std::move(payload)]() {
      if (auto& host = reader_window::activeHost()) {
        host->sendJson(payload);
      }
    });
  }

  REACT_METHOD(closeWindow)
  void closeWindow() noexcept {
    if (!context_) return;
    context_.UIDispatcher().Post([]() {
      if (auto& host = reader_window::activeHost()) {
        host->closeNative();
      }
    });
  }

 private:
  winrt::Microsoft::ReactNative::ReactContext context_{nullptr};
};

// A PackageProvider containing any turbo modules you define within this app project
struct CompReactPackageProvider
    : winrt::implements<CompReactPackageProvider, winrt::Microsoft::ReactNative::IReactPackageProvider> {
 public: // IReactPackageProvider
  void CreatePackage(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder) noexcept {
    AddAttributedModules(packageBuilder, true);
  }
};

// The entry point of the Win32 application
_Use_decl_annotations_ int CALLBACK WinMain(HINSTANCE instance, HINSTANCE, PSTR /* commandLine */, int showCmd) {
  // Initialize WinRT
  winrt::init_apartment(winrt::apartment_type::single_threaded);

  // Enable per monitor DPI scaling
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  // Find the path hosting the app exe file
  WCHAR appDirectory[MAX_PATH];
  GetModuleFileNameW(NULL, appDirectory, MAX_PATH);
  PathCchRemoveFileSpec(appDirectory, MAX_PATH);

  // Create a ReactNativeWin32App with the ReactNativeAppBuilder
  auto reactNativeWin32App{winrt::Microsoft::ReactNative::ReactNativeAppBuilder().Build()};

  // Configure the initial InstanceSettings for the app's ReactNativeHost
  auto settings{reactNativeWin32App.ReactNativeHost().InstanceSettings()};
  // Register any autolinked native modules
  RegisterAutolinkedNativeModulePackages(settings.PackageProviders());
  // Register any native modules defined within this app project
  settings.PackageProviders().Append(winrt::make<CompReactPackageProvider>());

    // When loading the JS bundle from a file (not Metro):
  // Set the path (on disk) where the .bundle file is located
  settings.BundleRootPath(std::wstring(L"file://").append(appDirectory).append(L"\\Bundle\\").c_str());

  // Set the name of the bundle file (without the .bundle extension)
  settings.JavaScriptBundleFile(L"index.windows");

  // JS Entry file to use when loading from Metro:
  settings.DebugBundlePath(L"index");

#if BUNDLE
  // Disable hot reload - bundle will be loaded from prebuilt bundle file.
  settings.UseFastRefresh(false);
#else
  // Enable hot reload - load the JS bundle from Metro
  settings.UseFastRefresh(true);
#endif
#if _DEBUG
  // For Debug builds
  // Enable Direct Debugging of JS
  settings.UseDirectDebugger(true);
  // Enable the Developer Menu
  settings.UseDeveloperSupport(true);
#else
  // For Release builds:
  // Disable Direct Debugging of JS
  settings.UseDirectDebugger(false);
  // Disable the Developer Menu
  settings.UseDeveloperSupport(false);
#endif

  // Get the AppWindow so we can configure its initial title and size
  auto appWindow{reactNativeWin32App.AppWindow()};
  appWindow.Title(L"\u77e5\u5c7f");
  materials::owner = winrt::Microsoft::UI::GetWindowFromWindowId(appWindow.Id());
  appWindow.Resize({1000, 720});
  const auto island = reactNativeWin32App.ReactNativeWindow().ReactNativeIsland();
  if (const auto root = island.RootVisual().try_as<winrt::Microsoft::UI::Composition::SpriteVisual>()) {
    root.Brush(island.Compositor().CreateColorBrush(startupBackground()));
  }

  appWindow.Closing([](auto const&, auto const&) noexcept {
    if (auto& host = reader_window::activeHost()) {
      host->closeNative();
    }
  });

  // Get the ReactViewOptions so we can set the initial RN component to load
  auto viewOptions{reactNativeWin32App.ReactViewOptions()};
  viewOptions.ComponentName(L"Zhiyu");

  // Start the app
  reactNativeWin32App.Start();
}
