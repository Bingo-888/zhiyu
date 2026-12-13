#pragma once

#include "Materials.h"
#include <filesystem>
#include <fstream>
#include <memory>
#include <regex>
#include <string>
#include <vector>
#include <winrt/Microsoft.ReactNative.h>
#include <winrt/Microsoft.Web.WebView2.Core.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Storage.Streams.h>

namespace reader_window {

using namespace winrt::Microsoft::Web::WebView2::Core;
using namespace winrt::Windows::Storage::Streams;

inline winrt::fire_and_forget readSourceRange(
    CoreWebView2Environment env,
    CoreWebView2WebResourceRequestedEventArgs args) {
  auto deferral = args.GetDeferral();
  winrt::apartment_context ui;
  InMemoryRandomAccessStream stream;
  std::wstring headers;
  bool success = false;
  try {
    auto request = args.Request();
    std::wstring uri(request.Uri());
    std::wstring range(request.Headers().GetHeader(L"Range"));
    std::wsmatch match, bytes;
    if (request.Method() != L"GET" ||
        !std::regex_match(uri, match, std::wregex(L"https://sources[.]invalid/sources/([a-zA-Z0-9_-]+)")) ||
        !std::regex_match(range, bytes, std::wregex(L"bytes=([0-9]*)-([0-9]*)"))) {
      throw winrt::hresult_invalid_argument();
    }
    co_await winrt::resume_background();
    auto path = materials::storageRoot() / L"sources" / match[1].str();
    auto size = std::filesystem::file_size(path);
    // Video players may send large or open-ended ranges: serve at most
    // 8 MiB per 206 response instead of failing the whole request.
    long long start = 0, end = 0;
    constexpr long long maxSpan = 8388608;
    if (bytes[1].str().empty() && bytes[2].str().empty()) {
      throw winrt::hresult_invalid_argument();
    } else if (bytes[1].str().empty()) {
      auto suffix = std::stoll(bytes[2].str());
      if (suffix <= 0) throw winrt::hresult_invalid_argument();
      start = static_cast<long long>(size) - std::min<long long>(suffix, static_cast<long long>(size));
      end = static_cast<long long>(size) - 1;
    } else {
      start = std::stoll(bytes[1].str());
      end = bytes[2].str().empty()
        ? std::min<long long>(static_cast<long long>(size) - 1, start + maxSpan - 1)
        : std::stoll(bytes[2].str());
    }
    if (start < 0 || static_cast<uint64_t>(start) >= size) {
      throw winrt::hresult_invalid_argument();
    }
    end = std::min(end, static_cast<long long>(size) - 1);
    if (end < start) throw winrt::hresult_invalid_argument();
    if (end - start + 1 > maxSpan) end = start + maxSpan - 1;
    std::vector<uint8_t> data(static_cast<size_t>(end - start + 1));
    std::ifstream input(path, std::ios::binary);
    if (!input.seekg(start).read(reinterpret_cast<char*>(data.data()), end - start + 1)) {
      throw winrt::hresult_invalid_argument();
    }
    DataWriter writer(stream);
    writer.WriteBytes(data);
    headers = L"Access-Control-Allow-Origin: https://reader.invalid\r\nCache-Control: no-store\r\nContent-Type: application/octet-stream\r\nContent-Range: bytes " +
        std::to_wstring(start) + L"-" + std::to_wstring(end) + L"/" + std::to_wstring(size);
    co_await writer.StoreAsync();
    writer.DetachStream();
    stream.Seek(0);
    success = true;
  } catch (...) {}
  co_await ui;
  try {
    args.Response(success ? env.CreateWebResourceResponse(stream, 206, L"Partial Content", headers)
                          : env.CreateWebResourceResponse(nullptr, 404, L"Not Found", L""));
  } catch (...) {}
  deferral.Complete();
}

struct WindowHost : std::enable_shared_from_this<WindowHost> {
  winrt::Microsoft::ReactNative::ReactContext context{nullptr};
  HWND hwnd{nullptr};
  CoreWebView2Controller controller{nullptr};
  CoreWebView2 core{nullptr};
  CoreWebView2::WebResourceRequested_revoker resourceRevoker;
  CoreWebView2::WebMessageReceived_revoker messageRevoker;
  CoreWebView2::NavigationStarting_revoker navRevoker;
  CoreWebView2::NewWindowRequested_revoker newWinRevoker;
  winrt::hstring pendingUri;

  void resizeBounds() noexcept {
    if (!hwnd || !controller) return;
    RECT rc{};
    if (GetClientRect(hwnd, &rc)) {
      try {
        controller.Bounds(winrt::Windows::Foundation::Rect{
            0.0f,
            0.0f,
            static_cast<float>(rc.right - rc.left),
            static_cast<float>(rc.bottom - rc.top),
        });
      } catch (...) {}
    }
  }

  void closeNative() noexcept {
    if (hwnd && IsWindow(hwnd)) {
      PostMessageW(hwnd, WM_CLOSE, 0, 0);
    }
  }

  void sendJson(std::string const& payload) noexcept {
    if (!core) return;
    try {
      core.PostWebMessageAsJson(winrt::to_hstring(payload));
    } catch (...) {}
  }

  winrt::fire_and_forget initWebView(HWND targetHwnd) {
    auto self = shared_from_this();
    try {
      auto userData = (materials::storageRoot() / L"webview2-reader").wstring();
      std::filesystem::create_directories(userData);
      auto env = co_await CoreWebView2Environment::CreateWithOptionsAsync(L"", userData, nullptr);
      if (hwnd != targetHwnd || !IsWindow(targetHwnd)) co_return;
      auto ctrl = co_await env.CreateCoreWebView2ControllerAsync(
          CoreWebView2ControllerWindowReference::CreateFromWindowHandle(reinterpret_cast<uint64_t>(targetHwnd)));
      if (hwnd != targetHwnd || !IsWindow(targetHwnd)) {
        ctrl.Close();
        co_return;
      }
      controller = ctrl;
      controller.IsVisible(true);
      resizeBounds();
      core = controller.CoreWebView2();

      wchar_t exe[32768];
      auto length = GetModuleFileNameW(nullptr, exe, ARRAYSIZE(exe));
      if (length && length < ARRAYSIZE(exe)) {
        auto readerDir = std::filesystem::path(exe).parent_path() / L"reader";
        core.SetVirtualHostNameToFolderMapping(L"reader.invalid", readerDir.c_str(), CoreWebView2HostResourceAccessKind::Deny);
      }
      core.AddWebResourceRequestedFilter(L"https://sources.invalid/sources/*", CoreWebView2WebResourceContext::All);

      resourceRevoker = core.WebResourceRequested(winrt::auto_revoke,
          [](CoreWebView2 const& sender, CoreWebView2WebResourceRequestedEventArgs const& args) {
            readSourceRange(sender.Environment(), args);
          });
      messageRevoker = core.WebMessageReceived(winrt::auto_revoke,
          [self](CoreWebView2 const&, CoreWebView2WebMessageReceivedEventArgs const& args) {
            try {
              auto msg = winrt::to_string(args.TryGetWebMessageAsString());
              if (self->context) {
                self->context.EmitJSEvent(L"RCTDeviceEventEmitter", L"zhiyuReaderMessage", msg);
              }
            } catch (...) {}
          });
      navRevoker = core.NavigationStarting(winrt::auto_revoke,
          [](CoreWebView2 const&, CoreWebView2NavigationStartingEventArgs const& args) {
            auto uri = std::wstring_view(args.Uri());
            bool allowed = uri == L"about:blank" ||
                uri.rfind(L"https://reader.invalid/", 0) == 0 ||
                uri.rfind(L"blob:https://reader.invalid/", 0) == 0;
            if (!allowed) args.Cancel(true);
          });
      newWinRevoker = core.NewWindowRequested(winrt::auto_revoke,
          [](CoreWebView2 const&, CoreWebView2NewWindowRequestedEventArgs const& args) {
            args.Handled(true);
          });

      if (!pendingUri.empty()) {
        core.Navigate(pendingUri);
      }
    } catch (...) {}
  }

  void handleDestroy() noexcept {
    resourceRevoker.revoke();
    messageRevoker.revoke();
    navRevoker.revoke();
    newWinRevoker.revoke();
    if (controller) {
      try { controller.Close(); } catch (...) {}
      controller = nullptr;
    }
    core = nullptr;
    hwnd = nullptr;
    if (materials::owner && IsWindow(materials::owner)) {
      if (IsIconic(materials::owner)) ShowWindow(materials::owner, SW_RESTORE);
      SetForegroundWindow(materials::owner);
    }
    if (context) {
      try {
        context.EmitJSEvent(L"RCTDeviceEventEmitter", L"zhiyuReaderClosed", true);
      } catch (...) {}
    }
  }
};

inline std::shared_ptr<WindowHost>& activeHost() {
  static std::shared_ptr<WindowHost> host;
  return host;
}

inline LRESULT CALLBACK readerWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  auto* host = reinterpret_cast<WindowHost*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  switch (msg) {
    case WM_NCCREATE: {
      auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
      return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
    case WM_SIZE:
      if (host) host->resizeBounds();
      return 0;
    case WM_CLOSE:
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      if (host) {
        host->handleDestroy();
        if (activeHost().get() == host) {
          activeHost().reset();
        }
      }
      return 0;
    default:
      return DefWindowProcW(hwnd, msg, wParam, lParam);
  }
}

inline void ensureWindowClass(HINSTANCE hInstance) {
  static bool registered = false;
  if (registered) return;
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = readerWndProc;
  wc.hInstance = hInstance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
  wc.lpszClassName = L"ZhiyuReaderWindow";
  RegisterClassExW(&wc);
  registered = true;
}

inline bool openOrNavigate(
    winrt::Microsoft::ReactNative::ReactContext const& context,
    std::wstring const& title,
    winrt::hstring const& uri) {
  auto& host = activeHost();
  if (host && host->hwnd && IsWindow(host->hwnd)) {
    SetWindowTextW(host->hwnd, title.c_str());
    host->pendingUri = uri;
    if (host->core) {
      host->core.Navigate(uri);
    }
    if (IsIconic(host->hwnd)) ShowWindow(host->hwnd, SW_RESTORE);
    SetForegroundWindow(host->hwnd);
    return true;
  }

  HINSTANCE hInstance = GetModuleHandleW(nullptr);
  ensureWindowClass(hInstance);
  host = std::make_shared<WindowHost>();
  host->context = context;
  host->pendingUri = uri;

  HWND hwnd = CreateWindowExW(
      0,
      L"ZhiyuReaderWindow",
      title.c_str(),
      WS_OVERLAPPEDWINDOW | WS_VISIBLE,
      CW_USEDEFAULT,
      CW_USEDEFAULT,
      1080,
      760,
      nullptr,
      nullptr,
      hInstance,
      host.get());
  if (!hwnd) {
    host.reset();
    return false;
  }
  host->hwnd = hwnd;
  ShowWindow(hwnd, SW_SHOW);
  UpdateWindow(hwnd);
  host->initWebView(hwnd);
  return true;
}

} // namespace reader_window
