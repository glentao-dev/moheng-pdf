"""墨衡 PDF 5.5 · OFD 版式文档读写。

- OFD → PDF：打开 .ofd 文件时在内部渲染为 PDF 进入同一套文档工作副本；
- PDF → OFD：另存 / 导出时把当前（或历史）版本按页保真封装为 OFD 1.1 包。

实现基于随 backend/_vendor 一起分发的 easyofd（Apache-2.0，作者 renoyuan），
其依赖 loguru（MIT）、xmltodict（Apache-2.0）、pyasn1（BSD-2）、win32-setctime（MIT）
也一并打包，运行时无需额外安装。
"""
from __future__ import annotations

import contextlib
import io
import sys
import warnings
from pathlib import Path

_VENDOR = Path(__file__).resolve().parent / "_vendor"
if str(_VENDOR) not in sys.path:
    sys.path.insert(0, str(_VENDOR))


def _ofd_class():
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        from loguru import logger  # type: ignore
        logger.remove()  # easyofd 的调试日志不写入桌面应用日志
        from easyofd import OFD  # type: ignore
    return OFD


def ofd_to_pdf_bytes(source) -> bytes:
    """把 OFD 文件（路径或字节）转换为 PDF 字节。"""
    if isinstance(source, (str, Path)):
        data = Path(source).read_bytes()
    else:
        data = bytes(source)
    if not data:
        raise RuntimeError("OFD 文件内容为空")
    OFD = _ofd_class()
    sink = io.StringIO()
    try:
        with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
            parser = OFD()
            parser.read(data, fmt="binary")
            out = parser.to_pdf()
    except Exception as exc:  # easyofd 内部异常类型不统一
        raise RuntimeError(f"OFD 解析失败：{exc}") from exc
    payload = bytes(out or b"")
    if not payload.startswith(b"%PDF"):
        raise RuntimeError("OFD 转换没有得到有效的 PDF 结果（文件可能已损坏或为加密 OFD）")
    return payload


def pdf_to_ofd_bytes(pdf_bytes) -> bytes:
    """把 PDF 字节按页渲染封装为 OFD 字节包（OFD.xml + Doc_0 结构）。"""
    payload = bytes(pdf_bytes or b"")
    if not payload.startswith(b"%PDF"):
        raise RuntimeError("PDF 内容无效")
    OFD = _ofd_class()
    sink = io.StringIO()
    try:
        with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
            out = OFD().pdf2ofd(payload, optional_text=False)
    except Exception as exc:
        raise RuntimeError(f"PDF 转 OFD 失败：{exc}") from exc
    data = bytes(out or b"")
    if not data:
        raise RuntimeError("OFD 生成失败：没有输出内容")
    return data
