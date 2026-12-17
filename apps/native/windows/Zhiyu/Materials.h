#pragma once
#include <filesystem>
#include <fstream>
#include <shobjidl.h>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Data.Pdf.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Editing.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <winrt/Windows.Storage.h>
#include <winrt/Windows.Storage.Streams.h>

namespace materials {
using namespace winrt::Windows;
using namespace Storage;
using namespace Storage::Streams;
using namespace Graphics::Imaging;
using namespace Media::Editing;
using Security::Cryptography::CryptographicBuffer;
using winrt::Windows::Data::Json::JsonValue;

inline HWND owner{};

inline std::filesystem::path storageRoot() {
  wchar_t local[32768];
  auto length = GetEnvironmentVariableW(L"LOCALAPPDATA", local, ARRAYSIZE(local));
  if (!length || length >= ARRAYSIZE(local)) throw winrt::hresult_invalid_argument();
  auto root = std::filesystem::path(local) / L"Zhiyu";
  wchar_t smoke[64];
  auto smokeLen = GetEnvironmentVariableW(L"ZHIYU_STORAGE_SMOKE", smoke, ARRAYSIZE(smoke));
  if (smokeLen == 32) {
    bool hex = true;
    for (DWORD i = 0; i < smokeLen; ++i) {
      wchar_t ch = smoke[i];
      if (!((ch >= L'0' && ch <= L'9') || (ch >= L'a' && ch <= L'f') || (ch >= L'A' && ch <= L'F'))) {
        hex = false;
        break;
      }
    }
    if (hex) root = root / L"smoke" / std::wstring_view(smoke, smokeLen);
  }
  return root;
}

inline std::filesystem::path shellItemPath(IShellItem *item) {
  PWSTR path{};
  winrt::check_hresult(item->GetDisplayName(SIGDN_FILESYSPATH, &path));
  std::filesystem::path result(path);
  CoTaskMemFree(path);
  return result;
}

inline std::filesystem::path pickedDialogPath(IFileDialog *dialog) {
  winrt::com_ptr<IShellItem> item;
  winrt::check_hresult(dialog->GetResult(item.put()));
  return shellItemPath(item.get());
}

inline winrt::fire_and_forget perform(
    std::string op, std::string id, std::string argument,
    winrt::Microsoft::ReactNative::ReactPromise<std::string> result) {
  try {
    co_await winrt::resume_background();
    if (id.empty() || id.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-") != std::string::npos)
      throw winrt::hresult_invalid_argument();
    const auto root = storageRoot();
    const auto source = root / L"sources" / id;
    const auto cover = root / L"covers" / id;
    const auto temp = root / L"temp" / id;
    std::filesystem::create_directories(root);
    for (const auto &folder : {root, source.parent_path(), cover.parent_path(), temp.parent_path()}) {
      std::filesystem::create_directory(folder);
      if (GetFileAttributesW(folder.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT) throw winrt::hresult_access_denied();
    }
    winrt::Windows::Data::Json::JsonObject meta;
    if (op == "pick" || op == "pickAnki") {
      auto dialog = winrt::create_instance<IFileOpenDialog>(CLSID_FileOpenDialog);
      const bool multiple = op == "pick" && argument == "multiple";
      COMDLG_FILTERSPEC filter = op == "pickAnki"
          ? COMDLG_FILTERSPEC{L"Anki (*.apkg;*.tsv;*.txt;*.csv)", L"*.apkg;*.tsv;*.txt;*.csv"}
          : COMDLG_FILTERSPEC{L"PDF / EPUB / MOBI / AZW3 / Video", L"*.pdf;*.epub;*.mobi;*.azw3;*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v"};
      winrt::check_hresult(dialog->SetFileTypes(1, &filter));
      DWORD options{};
      winrt::check_hresult(dialog->GetOptions(&options));
      winrt::check_hresult(dialog->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | (multiple ? FOS_ALLOWMULTISELECT : 0)));
      const auto status = dialog->Show(owner);
      if (status == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
        result.Resolve(std::string{});
        co_return;
      }
      winrt::check_hresult(status);
      if (multiple) {
        winrt::com_ptr<IShellItemArray> picked;
        winrt::check_hresult(dialog->GetResults(picked.put()));
        DWORD count{};
        winrt::check_hresult(picked->GetCount(&count));
        winrt::Windows::Data::Json::JsonArray stagedItems;
        for (DWORD index = 0; index < count; ++index) {
          winrt::com_ptr<IShellItem> item;
          winrt::check_hresult(picked->GetItemAt(index, item.put()));
          const auto original = shellItemPath(item.get());
          const auto stage = id + "-" + std::to_string(index);
          const auto staged = temp.parent_path() / std::filesystem::path(stage);
          std::filesystem::copy_file(original, staged, std::filesystem::copy_options::overwrite_existing);
          std::filesystem::path sidecar = staged;
          sidecar += L".json";
          std::ofstream metadata(sidecar, std::ios::binary | std::ios::trunc);
          metadata << winrt::to_string(original.filename().wstring());
          metadata.close();
          winrt::Windows::Data::Json::JsonObject entry;
          entry.Insert(L"filename", JsonValue::CreateStringValue(original.filename().wstring()));
          entry.Insert(L"size", JsonValue::CreateNumberValue(static_cast<double>(std::filesystem::file_size(staged))));
          entry.Insert(L"stage", JsonValue::CreateStringValue(winrt::to_hstring(stage)));
          stagedItems.Append(JsonValue::Parse(entry.Stringify()));
        }
        result.Resolve(winrt::to_string(stagedItems.Stringify()));
        co_return;
      }
      std::filesystem::path original = pickedDialogPath(dialog.get());
      const auto &target = op == "pickAnki" ? temp : source;
      std::filesystem::copy_file(original, target, std::filesystem::copy_options::overwrite_existing);
      meta.Insert(L"filename", JsonValue::CreateStringValue(original.filename().wstring()));
      meta.Insert(L"size", JsonValue::CreateNumberValue(static_cast<double>(std::filesystem::file_size(target))));
    } else if (op == "copyPicked") {
      if (argument.empty() || argument.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-") != std::string::npos)
        throw winrt::hresult_invalid_argument();
      const auto staged = temp.parent_path() / std::filesystem::path(argument);
      std::filesystem::path sidecar = staged;
      sidecar += L".json";
      std::ifstream metadata(sidecar, std::ios::binary);
      std::string filename;
      std::getline(metadata, filename);
      if (!metadata || filename.empty() || !std::filesystem::exists(staged))
        throw winrt::hresult_invalid_argument();
      std::filesystem::copy_file(staged, source, std::filesystem::copy_options::overwrite_existing);
      meta.Insert(L"filename", JsonValue::CreateStringValue(winrt::to_hstring(filename)));
      meta.Insert(L"size", JsonValue::CreateNumberValue(static_cast<double>(std::filesystem::file_size(source))));
    } else if (op == "saveAnki" || op == "saveFile") {
      auto dialog = winrt::create_instance<IFileSaveDialog>(CLSID_FileSaveDialog);
      const auto suggested = winrt::to_hstring(argument.empty() ? "zhiyu-export.apkg" : argument);
      const bool isApkg = op == "saveAnki"
          && argument.size() >= 5
          && argument.compare(argument.size() - 5, 5, ".apkg") == 0;
      const bool isAnkiText = op == "saveAnki" && !isApkg;
      COMDLG_FILTERSPEC filter = isApkg
          ? COMDLG_FILTERSPEC{L"Anki 牌组包 (*.apkg)", L"*.apkg"}
          : isAnkiText
              ? COMDLG_FILTERSPEC{L"Anki 制表符文本 (*.tsv)", L"*.tsv"}
              : COMDLG_FILTERSPEC{L"文本文件 (*.txt)", L"*.txt"};
      winrt::check_hresult(dialog->SetFileTypes(1, &filter));
      winrt::check_hresult(dialog->SetDefaultExtension(isApkg ? L"apkg" : isAnkiText ? L"tsv" : L"txt"));
      winrt::check_hresult(dialog->SetFileName(suggested.c_str()));
      const auto status = dialog->Show(owner);
      if (status == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
        result.Resolve(std::string{});
        co_return;
      }
      winrt::check_hresult(status);
      std::filesystem::path destination = pickedDialogPath(dialog.get());
      std::filesystem::copy_file(temp, destination, std::filesystem::copy_options::overwrite_existing);
      std::error_code ec;
      std::filesystem::remove(temp, ec);
      result.Resolve(std::string{"saved"});
      co_return;
    } else if (op == "writeTemp") {
      const bool append = argument.rfind("append:", 0) == 0;
      const auto payload = append ? argument.substr(7) : argument;
      std::vector<uint8_t> bytes;
      if (!payload.empty()) {
        auto buffer = CryptographicBuffer::DecodeFromBase64String(winrt::to_hstring(payload));
        bytes.resize(buffer.Length());
        DataReader::FromBuffer(buffer).ReadBytes(bytes);
      }
      std::ofstream output(temp, std::ios::binary | (append ? std::ios::app : std::ios::trunc));
      if (!bytes.empty()) {
        output.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
      }
      if (!output) throw winrt::hresult_error(E_FAIL);
      result.Resolve(std::string{"ok"});
      co_return;
    } else if (op == "tempSize") {
      result.Resolve(std::filesystem::exists(temp) ? std::to_string(std::filesystem::file_size(temp)) : "0");
      co_return;
    } else if (op == "deleteTemp") {
      std::error_code ec;
      for (const auto &suffix : {L"", L"-wal", L"-shm"}) {
        std::filesystem::remove(std::filesystem::path(temp.wstring() + suffix), ec);
      }
      std::filesystem::remove(std::filesystem::path(temp.wstring() + L".json"), ec);
      result.Resolve(std::string{"ok"});
      co_return;
    } else if (op == "read" || op == "readTemp" || op == "thumbnail") {
      const auto &path = op == "read" ? source : op == "readTemp" ? temp : cover;
      auto offset = (op == "read" || op == "readTemp") ? std::stoull(argument) : 0;
      auto count = (op == "read" || op == "readTemp") ? std::stoull(argument.substr(argument.find(',') + 1)) : std::filesystem::file_size(path);
      if (!count || count > 8388608) throw winrt::hresult_invalid_argument();
      std::ifstream input(path, std::ios::binary);
      std::vector<uint8_t> bytes(static_cast<size_t>(count));
      if (!input.seekg(static_cast<std::streamoff>(offset)).read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(count)))
        throw winrt::hresult_invalid_argument();
      auto encoded = CryptographicBuffer::EncodeToBase64String(CryptographicBuffer::CreateFromByteArray(bytes));
      result.Resolve((op == "thumbnail" ? "data:image/jpeg;base64," : "") + winrt::to_string(encoded));
      co_return;
    } else {
      auto file = co_await StorageFile::GetFileFromPathAsync(source.wstring());
      InMemoryRandomAccessStream stream;
      if (op == "pdf") {
        auto pdf = co_await winrt::Windows::Data::Pdf::PdfDocument::LoadFromFileAsync(file);
        meta.Insert(L"pages", JsonValue::CreateNumberValue(pdf.PageCount()));
        auto page = pdf.GetPage(0);
        winrt::Windows::Data::Pdf::PdfPageRenderOptions options;
        options.DestinationWidth(480);
        co_await page.RenderToStreamAsync(stream, options);
        page.Close();
      } else if (op == "video") {
        auto clip = co_await MediaClip::CreateFromFileAsync(file);
        MediaComposition movie;
        movie.Clips().Append(clip);
        meta.Insert(L"duration", JsonValue::CreateNumberValue(std::chrono::duration<double>(clip.OriginalDuration()).count()));
        auto frame = co_await movie.GetThumbnailAsync({}, 640, 360, VideoFramePrecision::NearestFrame);
        co_await RandomAccessStream::CopyAsync(frame, stream);
      } else {
        co_await stream.WriteAsync(CryptographicBuffer::DecodeFromBase64String(winrt::to_hstring(argument)));
      }
      stream.Seek(0);
      auto decoder = co_await BitmapDecoder::CreateAsync(stream);
      BitmapTransform transform;
      transform.ScaledWidth(op == "video" ? 640 : 480);
      transform.ScaledHeight(op == "video" ? 360 : 720);
      auto pixels = co_await decoder.GetPixelDataAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Ignore,
          transform, ExifOrientationMode::IgnoreExifOrientation, ColorManagementMode::DoNotColorManage);
      InMemoryRandomAccessStream output;
      auto encoder = co_await BitmapEncoder::CreateAsync(BitmapEncoder::JpegEncoderId(), output);
      auto buffer = pixels.DetachPixelData();
      encoder.SetPixelData(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Ignore, transform.ScaledWidth(),
          transform.ScaledHeight(), 96, 96, buffer);
      co_await encoder.FlushAsync();
      output.Seek(0);
      DataReader reader(output.GetInputStreamAt(0));
      auto size = co_await reader.LoadAsync(static_cast<uint32_t>(output.Size()));
      auto folder = co_await StorageFolder::GetFolderFromPathAsync(cover.parent_path().wstring());
      auto target = co_await folder.CreateFileAsync(winrt::to_hstring(id), CreationCollisionOption::ReplaceExisting);
      co_await FileIO::WriteBufferAsync(target, reader.ReadBuffer(size));
      meta.Insert(L"bytes", JsonValue::CreateNumberValue(size));
    }
    result.Resolve(winrt::to_string(meta.Stringify()));
  } catch (...) {
    result.Reject("Material operation failed");
  }
}
}
