import { strToU8, zipSync } from 'fflate';
export function epubFixture() {
  const chapter = text => '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>测试</title></head><body><h1>' + text
    + '</h1><p>间隔复习可以帮助记忆。</p></body></html>';
  const entries = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'book.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:zhiyu-smoke</dc:identifier><dc:title>学习样本</dc:title><dc:creator>测试作者</dc:creator><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    'nav.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">第一章</a></li><li><a href="b.xhtml">第二章</a></li></ol></nav></body></html>',
    'cover.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#6750a4"/><text x="150" y="230" fill="#fff" font-size="28" text-anchor="middle">学习样本</text></svg>',
    'a.xhtml': chapter('第一章正文'),
    'b.xhtml': chapter('第二章正文'),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([key, body]) => [key, strToU8(body)]))));
}
