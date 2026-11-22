import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const android = Capacitor.getPlatform() === 'android';

export const canOpenReaderWindow = () => !android
  && !matchMedia('(max-width: 700px)').matches
  && (Boolean(window.zhiyu?.openReader) || typeof window.open === 'function');

export async function openReaderWindow(id) {
  if (window.zhiyu?.openReader) return window.zhiyu.openReader(id);
  const target = new URL(location.href);
  target.hash = 'reader/' + encodeURIComponent(id);
  const popup = window.open(target.href, 'zhiyu-reader-' + id,
    'popup=yes,width=1080,height=860');
  return Boolean(popup);
}

export async function closeReaderWindow() {
  if (window.zhiyu?.closeReader) return window.zhiyu.closeReader();
  if (window.opener) {
    window.close();
    return true;
  }
  return false;
}

export function readBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function saveFile(name, blob) {
  if (window.zhiyu) {
    await window.zhiyu.save(name, await blob.arrayBuffer());
    return;
  }
  if (android) {
    const { uri } = await Filesystem.writeFile({
      directory: Directory.Cache,
      path: name,
      data: await readBase64(blob),
    });
    await Share.share({ title: name, url: uri, dialogTitle: '导出到其他应用' });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

