# 第三方组件说明

墨衡 PDF 自有工程代码采用 **Apache License 2.0** 发布（见 `LICENSE` 与 `NOTICE`）。

本文件列出的第三方组件**不纳入 Apache 2.0 再授权**，各自遵循其原始许可证；对外分发二进制前请以各组件随附许可证原文为准。公开源码仓库只包含自有源码与必要的第三方许可说明，不包含 release/ 二进制发行包、vendor/ 下的 LibreDWG/Ghostscript/Tesseract、desktop/lib 的 WebView2 程序集或便携 Python 运行时；构建时按 `requirements.txt`、`docs/` 与第三方项目官方渠道准备依赖。

| 组件 | 用途 | 常见许可证/提示 |
|---|---|---|
| Rust crates（eframe/egui/wgpu/rfd 等） | 桌面 GUI 与系统能力 | MIT / Apache-2.0 等，详见 Cargo.lock 与 crates.io 元数据 |
| PDFium（pdfium-render 加载） | GUI PDF 阅读渲染 | BSD-3-Clause 风格；随包二进制请保留其许可声明 |
| PyMuPDF / MuPDF | PDF 渲染、编辑、加工 | AGPL-3.0 或商业许可；闭源对外分发需评估商业授权义务 |
| pdf2docx、PyMuPDF 等 Python 包 | 格式转换 | 各包许可证，保留分发声明 |
| Pillow、python-docx、python-pptx、openpyxl、reportlab、pypdf、ezdxf | 图像与 Office 产物 | 各包元数据声明；部分为 BSD/MIT，reportlab 为 BSD 风格 |
| CPython 运行时 | 自带 Python | PSF License；完整许可见 runtime/python 内许可文件 |
| LibreOffice | Office/部分格式版式转换 | MPL-2.0/LGPL 等；当前作为本机外部程序自动发现，未打进本便携运行时 |
| LibreDWG（v6.1 随包） | DWG→DXF 读取、DXF→DWG 写出（dwg2dxf / dxf2dwg / dwgwrite 等） | GPL-3.0+；位于 `app/vendor/libredwg` 与 `app/vendor/libredwg-write`，许可原文见 `licenses/LibreDWG-GPL-3.0.txt`；上游源码：https://github.com/LibreDWG/libredwg |
| ezdxf 1.4.5（v6.1 CAD 编辑） | DXF 读写、图层/实体/块/标注、PyMuPDF 绘图后端 | MIT；https://github.com/mozman/ezdxf ，版权与许可元数据随内置 Python 的 ezdxf dist-info |
| Windows.Media.Ocr / PowerShell | 本机 OCR | 依赖目标 Windows 系统与已装语言包 |
| Tesseract OCR 5.x（v6.0 可选随包） | 本地多语言 OCR 与可搜索文字层 | Apache-2.0；位于 `app/vendor/tools/tesseract`，许可说明见 `licenses/Tesseract-NOTICE.txt` |
| Ghostscript 10.x（v6.0 可选随包） | PDF/A-2b、有损压缩方案 | AGPL-3.0 或商业许可；位于 `app/vendor/tools/gs`，完整许可见 `licenses/Ghostscript-COPYING.txt` 与上游源码地址 |
| requests / urllib3 / idna / charset-normalizer / certifi | v2.2+ 翻译提供商 HTTPS 调用 | Apache-2.0 / MIT / BSD 风格；已随内置运行时，许可证元数据见各 dist-info |
| pikepdf 10.19.0（内嵌 libqpdf 12.4.4） | v2.3+ 无损对象流与 Flate 等级 9 重压缩 | pikepdf MPL-2.0；qpdf Apache-2.0；Windows 绑定含 MPL/Apache 等第三方声明，详见 pikepdf dist-info METADATA，随包 pikepdf.libs 为官方 wheel 原生依赖 |
| Zopfli 0.4.3（Python 绑定及原生库） | v2.3+ 无损 DEFLATE/Flate 二次重压缩 | Apache-2.0；随包 `zopfli`、`zopfli.libs` 为官方 wheel 内容 |
| packaging 26.4 | pikepdf 版本解析依赖 | Apache-2.0 或 BSD-2-Clause（按 dist-info METADATA） |

## v5.3 · bookport（MIT）

`backend/ebooks.py` 中的 `_HuffCdic` 读取/解压实现改编自 **bookport** 的 `src/bookport/palm.py`（HUFF/CDIC 解码器，未引入其写入功能）。来源：https://github.com/crisptech/bookport 。

```text
MIT License

Copyright (c) 2026 Pure Tech

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

其他参考（未复制源码）：PyMuPDF `find_tables()` 与 PR #5085 的表格边缘预判思路；crosspoint-reader PR #4686 的 XHTML 容错思路。

该文件是工程交付提示，不替代逐包许可证正文；产品化发布时请生成 SBOM 并完成相应许可合规审查。

## v5.5 · OFD 支持（随 `backend/_vendor` 分发的纯 Python 包）

| 组件 | 版本 | 用途 | 许可证 | 来源 |
|---|---|---|---|---|
| easyofd | 20260427 | OFD ↔ PDF 解析与写出 | Apache-2.0 | https://github.com/renoyuan/easyofd |
| loguru | 0.8.0 | easyofd 日志接口 | MIT | https://github.com/Delgan/loguru |
| xmltodict | 1.1.1 | OFD XML 解析 | Apache-2.0 | https://github.com/martinblech/xmltodict |
| pyasn1 | 0.6.5 | OFD 签名结构解码（easyofd 依赖） | BSD-2-Clause | https://github.com/pyasn1/pyasn1 |
| win32-setctime | 1.x | loguru Windows 文件时间支持 | MIT | https://github.com/Delgan/win32-setctime |

墨衡对 easyofd 的本地修改（Apache-2.0 §4 要求的修改声明）：`easyofd/draw/ofdtemplate.py` 的 `OFDStructure.__call__` 改为始终使用系统临时目录并在内存中打包 ZIP（原实现 `test=True` 时在当前目录创建 `./test` 与 `test.ofd`，并发或重复调用会冲突，且会在工作目录留下临时文件）。另修改 `easyofd/parser_ofd/file_deal.py`：`FileRead` 的临时 zip 与解压目录改到系统临时目录 (`tempfile.mkdtemp`) 并在读取后清理，避免工作目录路径含点号（如发布目录 墨衡PDF5.5.0）时 `split('.')` 截断解压路径、以及向当前目录写入临时文件。其余代码保持原样；运行时由 `backend/ofd.py` 关闭 loguru 的调试输出。
