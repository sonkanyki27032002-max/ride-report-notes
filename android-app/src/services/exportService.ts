import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { RideBackup, isNativeAndroid } from '../native/plugins';
import { sanitizeFileName, uint8ToBase64 } from '../utils/fileUtils';
import { readPhotoAsBase64 } from './repository';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type InspectionReport,
  type UserProfile,
} from '../types/models';

export type SaveDestination = 'SAF' | 'DOWNLOADS' | 'SHARE';

export async function deliverExportedFile(opts: {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  destination?: SaveDestination;
  shareTitle?: string;
}): Promise<{ saved: boolean; cancelled?: boolean; message: string }> {
  const dest = opts.destination || 'SAF';
  if (isNativeAndroid()) {
    const base64Data = uint8ToBase64(opts.bytes);
    if (dest === 'SHARE') {
      const res = await RideBackup.shareFile({
        base64Data,
        fileName: opts.fileName,
        mimeType: opts.mimeType,
        title: opts.shareTitle || opts.fileName,
      });
      return {
        saved: res.shared,
        message: res.shared
          ? `Đã mở bảng chia sẻ cho file ${opts.fileName}`
          : res.error || 'Không thể chia sẻ file.',
      };
    }
    if (dest === 'DOWNLOADS') {
      const res = await RideBackup.saveFileToDownloads({
        base64Data,
        fileName: opts.fileName,
        mimeType: opts.mimeType,
      });
      return {
        saved: res.saved,
        message: res.saved
          ? `Đã lưu file tại ${res.displayPath || `Downloads/RideReportNotes/${opts.fileName}`}`
          : res.error || 'Không thể lưu vào Downloads.',
      };
    }
    const res = await RideBackup.saveFileWithSAF({
      base64Data,
      fileName: opts.fileName,
      mimeType: opts.mimeType,
    });
    if (res.cancelled) {
      return { saved: false, cancelled: true, message: 'Người dùng đã hủy chọn vị trí lưu.' };
    }
    return {
      saved: res.saved,
      message: res.saved
        ? `Đã lưu thành công: ${res.displayPath || opts.fileName}`
        : res.error || 'Lưu file thất bại.',
    };
  }

  const blob = new Blob([opts.bytes as unknown as BlobPart], { type: opts.mimeType });
  saveAs(blob, opts.fileName);
  return { saved: true, message: `Đã tải xuống ${opts.fileName}` };
}

function priorityExcelLabel(priority: string): string {
  const p = normalizePriority(priority);
  if (p === 'TYPE 1') return '1';
  if (p === 'TYPE 2') return '2';
  if (p === 'THEO DÕI') return 'THEO DÕI';
  return '3';
}

function priorityExcelColor(priority: string): string {
  const p = normalizePriority(priority);
  if (p === 'TYPE 1') return 'FFDC2626';
  if (p === 'TYPE 2') return 'FFF59E0B';
  if (p === 'THEO DÕI') return 'FF7C3AED';
  return 'FF2563EB';
}

async function resolveFindingImagesForExport(
  finding: InspectionFinding,
  maxPhotos = 5
): Promise<Array<{ base64: string; extension: 'jpeg' | 'png'; dataUrl: string }>> {
  const results: Array<{ base64: string; extension: 'jpeg' | 'png'; dataUrl: string }> = [];
  if (finding.photos && finding.photos.length > 0) {
    const slice = maxPhotos > 0 ? finding.photos.slice(0, maxPhotos) : finding.photos;
    for (const photo of slice) {
      const loaded = await readPhotoAsBase64(photo);
      if (loaded) results.push(loaded);
    }
  }
  if (results.length === 0 && finding.thumbnail) {
    const m = finding.thumbnail.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/);
    if (m) {
      results.push({
        base64: m[2],
        extension: m[1] === 'png' ? 'png' : 'jpeg',
        dataUrl: finding.thumbnail,
      });
    }
  }
  return results;
}

/**
 * Exact Sun Group / TÜV NORD Excel workbook generator.
 * Preserves 100% of existing sheet layout, columns, fonts, colors, formulas, and embedded photos.
 */
export async function buildSunGroupExcelWorkbook(
  report: InspectionReport,
  areas: InspectionArea[],
  findings: InspectionFinding[]
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = report.inspectorName || 'Trịnh Văn Sơn (SHE)';
  wb.lastModifiedBy = report.inspectorName || 'Trịnh Văn Sơn (SHE)';
  wb.created = new Date();
  wb.modified = new Date();

  const headerBg = 'FFFFFF00';
  const headerFont: Partial<ExcelJS.Font> = {
    name: 'Times New Roman',
    size: 11,
    bold: true,
    color: { argb: 'FF000000' },
  };
  const headerBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };
  const cellBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  const uniqueAreaNames = Array.from(
    new Set([...areas.map((a) => a.name.trim()), ...findings.map((f) => f.areaName.trim())])
  ).filter(Boolean);

  // Sheet 1: Tổng Hợp
  const wsSummary = wb.addWorksheet('Tổng Hợp', { views: [{ showGridLines: true }] });
  wsSummary.columns = [
    { key: 'tt', width: 6 },
    { key: 'dossier', width: 14 },
    { key: 'ride', width: 34 },
    { key: 'inspDate', width: 13 },
    { key: 'testMark', width: 20 },
    { key: 'result', width: 10 },
    { key: 'validUntil', width: 14 },
    { key: 'type1', width: 10 },
    { key: 'type2', width: 10 },
    { key: 'type3', width: 10 },
    { key: 'followUp', width: 12 },
    { key: 'total', width: 12 },
    { key: 'remarks', width: 44 },
  ];

  const summaryHeaders = [
    'TT\nNO:',
    'MÃ HỒ SƠ\nDOSSIER',
    'TRÒ CHƠI\nRIDE',
    'NGÀY KĐ\nINSP. DATE',
    'SỐ TEM\nTEST MARK',
    'KẾT QUẢ\nRESULT',
    'HIỆU LỰC ĐẾN\nVALID UNTIL',
    'TYPE 1',
    'TYPE 2',
    'TYPE 3',
    'THEO DÕI',
    'TỔNG\nTOTAL',
    'GHI CHÚ\nREMARKS',
  ];

  const sumHeadRow = wsSummary.getRow(1);
  sumHeadRow.height = 36;
  summaryHeaders.forEach((h, idx) => {
    const cell = sumHeadRow.getCell(idx + 1);
    cell.value = h;
    cell.font = headerFont;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerBg } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = headerBorder;
  });

  let rowNum = 2;
  let totalT1 = 0;
  let totalT2 = 0;
  let totalT3 = 0;
  let totalFU = 0;

  uniqueAreaNames.forEach((areaName, idx) => {
    const areaFindings = findings.filter((f) => f.areaName.trim() === areaName);
    const t1 = areaFindings.filter((f) => normalizePriority(f.priority) === 'TYPE 1').length;
    const t2 = areaFindings.filter((f) => normalizePriority(f.priority) === 'TYPE 2').length;
    const t3 = areaFindings.filter((f) => normalizePriority(f.priority) === 'TYPE 3').length;
    const fu = areaFindings.filter((f) => normalizePriority(f.priority) === 'THEO DÕI').length;
    totalT1 += t1;
    totalT2 += t2;
    totalT3 += t3;
    totalFU += fu;

    const resultCode = t1 > 0 ? 'C' : t2 > 0 ? 'B' : 'A';
    const r = wsSummary.getRow(rowNum);
    r.height = 24;
    r.getCell(1).value = idx + 1;
    r.getCell(2).value = '—';
    r.getCell(3).value = areaName;
    r.getCell(4).value = report.date;
    r.getCell(5).value = '—';
    r.getCell(6).value = resultCode;
    r.getCell(7).value = '—';
    r.getCell(8).value = t1 || '';
    r.getCell(9).value = t2 || '';
    r.getCell(10).value = t3 || '';
    r.getCell(11).value = fu || '';
    r.getCell(12).value = areaFindings.length;
    r.getCell(13).value = t1 > 0 ? 'Cần hoàn tất Type 1 & 2 trước khi vận hành' : 'Bình thường';

    for (let c = 1; c <= 13; c++) {
      const cell = r.getCell(c);
      cell.font = { name: 'Times New Roman', size: 11 };
      cell.alignment = { horizontal: c === 3 || c === 13 ? 'left' : 'center', vertical: 'middle' };
      cell.border = cellBorder;
      if (c === 6) {
        cell.font = {
          name: 'Times New Roman',
          size: 11,
          bold: true,
          color: {
            argb: resultCode === 'A' ? 'FF15803D' : resultCode === 'B' ? 'FFB45309' : 'FFDC2626',
          },
        };
      }
    }
    rowNum++;
  });

  const totalRow = wsSummary.getRow(rowNum);
  totalRow.height = 26;
  totalRow.getCell(3).value = 'TỔNG CỘNG / TOTAL';
  totalRow.getCell(8).value = totalT1;
  totalRow.getCell(9).value = totalT2;
  totalRow.getCell(10).value = totalT3;
  totalRow.getCell(11).value = totalFU;
  totalRow.getCell(12).value = findings.length;
  for (let c = 1; c <= 13; c++) {
    const cell = totalRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.font = { name: 'Times New Roman', size: 11, bold: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF000000' } },
      bottom: { style: 'double', color: { argb: 'FF000000' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
    if (c >= 8 && c <= 12) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
  }

  // Pre-resolve photos once per finding so we don't read disk twice for Sheet 2 & Area sheets
  const findingImageCache = new Map<
    string,
    Array<{ base64: string; extension: 'jpeg' | 'png'; dataUrl: string }>
  >();
  const workbookImageIdCache = new Map<string, number>();
  for (const f of findings) {
    findingImageCache.set(f.id, await resolveFindingImagesForExport(f));
  }

  const findingHeaders = [
    'TT\nNO:',
    'NGÀY\nDATE',
    'KHU VỰC\nAREA',
    'TÊN BỘ PHẬN/ THIẾT BỊ \nNAME OF PART/ EQUIPMENT',
    'MÔ TẢ RỦI RO\nFINDINGS',
    'HÌNH ẢNH\nPICTURES',
    'CẤP ĐỘ ƯU TIÊN\nPRIORITY LEVEL',
    'ĐỀ XUẤT\nRECOMMENDATIONS',
    'NHẬN XÉT BỞI\nINSPECTED BY',
  ];

  const writeFindingsSheet = (ws: ExcelJS.Worksheet, list: InspectionFinding[], emptyAreaName?: string) => {
    let maxPhotos = 1;
    list.forEach((f) => {
      const cnt = Math.min(5, findingImageCache.get(f.id)?.length || 0);
      if (cnt > maxPhotos) maxPhotos = cnt;
    });
    const picColWidth = 26 + (Math.min(5, Math.max(1, maxPhotos)) - 1) * 22;

    ws.columns = [
      { key: 'no', width: 6 },
      { key: 'date', width: 13 },
      { key: 'area', width: 28 },
      { key: 'equipment', width: 28 },
      { key: 'finding', width: 44 },
      { key: 'picture', width: picColWidth },
      { key: 'priority', width: 24 },
      { key: 'recommendation', width: 38 },
      { key: 'inspectedBy', width: 24 },
    ];

    const hRow = ws.getRow(1);
    hRow.height = 36;
    findingHeaders.forEach((h, idx) => {
      const cell = hRow.getCell(idx + 1);
      cell.value = h;
      cell.font = headerFont;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerBg } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = headerBorder;
    });

    if (list.length === 0 && emptyAreaName) {
      const r = ws.getRow(2);
      r.height = 32;
      r.getCell(1).value = 1;
      r.getCell(2).value = report.date;
      r.getCell(3).value = emptyAreaName;
      r.getCell(4).value = '—';
      r.getCell(5).value = '(Chưa ghi nhận phát hiện rủi ro / No finding recorded)';
      r.getCell(6).value = '—';
      r.getCell(7).value = 'THEO DÕI';
      r.getCell(8).value = 'Tiếp tục theo dõi kiểm tra định kỳ';
      r.getCell(9).value = report.inspectorName || 'Trịnh Văn Sơn (SHE)';
      for (let c = 1; c <= 9; c++) {
        const cell = r.getCell(c);
        cell.font = { name: 'Times New Roman', size: 11, italic: c === 5 };
        cell.alignment = {
          horizontal: c === 3 || c === 5 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
        cell.border = cellBorder;
      }
      return;
    }

    let rIdx = 2;
    list.forEach((f, idx) => {
      const row = ws.getRow(rIdx);
      row.height = 100;
      row.getCell(1).value = idx + 1;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(1).font = { name: 'Times New Roman', size: 11, bold: true };

      row.getCell(2).value = f.date;
      row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      row.getCell(2).font = { name: 'Times New Roman', size: 11 };

      row.getCell(3).value = f.areaName;
      row.getCell(3).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(3).font = { name: 'Times New Roman', size: 11, bold: true };

      row.getCell(4).value = f.equipment || '';
      row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(4).font = {
        name: 'Times New Roman',
        size: 11,
        bold: true,
        color: { argb: 'FF1E293B' },
      };

      row.getCell(5).value = f.findingDescription;
      row.getCell(5).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(5).font = { name: 'Times New Roman', size: 11 };

      const imgs = findingImageCache.get(f.id) || [];
      if (imgs.length > 0) {
        imgs.forEach((img, pIdx) => {
          try {
            const cacheKey = `${f.id}::${pIdx}`;
            let imgId = workbookImageIdCache.get(cacheKey);
            if (imgId === undefined) {
              imgId = wb.addImage({ base64: img.base64, extension: img.extension });
              workbookImageIdCache.set(cacheKey, imgId);
            }
            const xOffsetPx = 8 + pIdx * (130 + 8);
            ws.addImage(imgId, {
              tl: {
                nativeCol: 5,
                nativeColOff: Math.round(xOffsetPx * 9525),
                nativeRow: rIdx - 1,
                nativeRowOff: Math.round(12 * 9525),
              } as ExcelJS.Anchor,
              ext: { width: 130, height: 95 },
              editAs: 'oneCell',
            });
          } catch (err) {
            console.warn('Error embedding photo in Excel:', err);
          }
        });
      } else {
        const picCell = row.getCell(6);
        picCell.value = '(Không có ảnh trong báo cáo / No picture in report)';
        picCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        picCell.font = {
          name: 'Times New Roman',
          size: 11,
          italic: true,
          color: { argb: 'FF94A3B8' },
        };
      }

      const priCell = row.getCell(7);
      priCell.value = priorityExcelLabel(f.priority);
      priCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      priCell.font = {
        name: 'Times New Roman',
        size: 11,
        bold: true,
        color: { argb: 'FFFFFFFF' },
      };
      priCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: priorityExcelColor(f.priority) },
      };

      row.getCell(8).value = f.recommendation || '—';
      row.getCell(8).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(8).font = { name: 'Times New Roman', size: 11, color: { argb: 'FF15803D' } };

      row.getCell(9).value = f.inspectedBy || report.inspectorName || 'Trịnh Văn Sơn (SHE)';
      row.getCell(9).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      row.getCell(9).font = { name: 'Times New Roman', size: 11, color: { argb: 'FF475569' } };

      for (let c = 1; c <= 9; c++) {
        row.getCell(c).border = cellBorder;
      }
      rIdx++;
    });
  };

  // Sheet 2: Tất Cả Phát Hiện
  const wsAll = wb.addWorksheet('Tất Cả Phát Hiện', { views: [{ showGridLines: true }] });
  writeFindingsSheet(wsAll, findings);

  // Per-Area Sheets (case-insensitive unique names, no leading/trailing apostrophe)
  const usedNamesLower = new Set(['tổng hợp', 'tất cả phát hiện']);
  uniqueAreaNames.forEach((areaName, idx) => {
    const areaFindings = findings.filter((f) => f.areaName.trim() === areaName);
    const base =
      areaName
        .split('/')[0]
        .replace(/[:\\/?*[\]]/g, '')
        .replace(/^'+|'+$/g, '')
        .trim()
        .substring(0, 28) || `KhuVuc_${idx + 1}`;
    let sheetName = base;
    let suffix = 1;
    while (usedNamesLower.has(sheetName.toLowerCase())) {
      suffix++;
      sheetName = `${base.substring(0, 24)} (${suffix})`;
    }
    usedNamesLower.add(sheetName.toLowerCase());
    const wsArea = wb.addWorksheet(sheetName, { views: [{ showGridLines: true }] });
    writeFindingsSheet(wsArea, areaFindings, areaName);
  });

  return wb;
}

export async function generateExcelBytes(
  report: InspectionReport,
  areas: InspectionArea[],
  findings: InspectionFinding[]
): Promise<Uint8Array> {
  const wb = await buildSunGroupExcelWorkbook(report, areas, findings);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export async function exportReportExcel(
  report: InspectionReport,
  areas: InspectionArea[],
  findings: InspectionFinding[],
  destination: SaveDestination = 'SAF'
): Promise<{ saved: boolean; cancelled?: boolean; message: string }> {
  const bytes = await generateExcelBytes(report, areas, findings);
  const safeTitle = sanitizeFileName(report.title, 'RideReport');
  return deliverExportedFile({
    bytes,
    fileName: `${safeTitle}_V1.xlsx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    destination,
    shareTitle: `Báo cáo Excel - ${report.title}`,
  });
}

/**
 * Generates clean, printable HTML for both Word (.doc) export and Print/PDF output.
 * Preserves line breaks (\n -> <br/>) and supports TYPE 1/2/3/THEO DÕI.
 */
export async function buildPrintableReportHtml(
  report: InspectionReport,
  areas: InspectionArea[],
  findings: InspectionFinding[]
): Promise<string> {
  const t1 = findings.filter((f) => normalizePriority(f.priority) === 'TYPE 1').length;
  const t2 = findings.filter((f) => normalizePriority(f.priority) === 'TYPE 2').length;
  const t3 = findings.filter((f) => normalizePriority(f.priority) === 'TYPE 3').length;
  const fu = findings.filter((f) => normalizePriority(f.priority) === 'THEO DÕI').length;

  const uniqueAreaNames = Array.from(
    new Set([...areas.map((a) => a.name.trim()), ...findings.map((f) => f.areaName.trim())])
  ).filter(Boolean);

  let sectionsHtml = '';
  for (const areaName of uniqueAreaNames) {
    const areaFindings = findings.filter((f) => f.areaName.trim() === areaName);
    if (areaFindings.length === 0) continue;
    sectionsHtml += `
      <h2 style="color: #1e3a8a; border-bottom: 2px solid #3b82f6; padding-bottom: 4px; margin-top: 24px; page-break-after: avoid;">
        Khu vực: ${escapeHtml(areaName)} (${areaFindings.length} phát hiện)
      </h2>
      <table border="1" cellpadding="8" cellspacing="0" style="border-collapse: collapse; width: 100%; font-family: Arial, sans-serif; font-size: 11px;">
        <tr style="background-color: #1e293b; color: white; text-align: center;">
          <th style="width: 8%;">ID</th>
          <th style="width: 14%;">Thiết Bị</th>
          <th style="width: 30%;">Nội Dung Lỗi / Finding</th>
          <th style="width: 20%;">Ảnh Hiện Trường</th>
          <th style="width: 10%;">Mức Độ</th>
          <th style="width: 18%;">Khuyến Nghị</th>
        </tr>`;

    for (const f of areaFindings) {
      const p = normalizePriority(f.priority);
      const bg =
        p === 'TYPE 1'
          ? '#dc2626'
          : p === 'TYPE 2'
            ? '#f59e0b'
            : p === 'THEO DÕI'
              ? '#7c3aed'
              : '#2563eb';
      const label =
        p === 'TYPE 1'
          ? 'Type 1 (Đỏ)'
          : p === 'TYPE 2'
            ? 'Type 2 (Cam)'
            : p === 'THEO DÕI'
              ? 'Theo Dõi (Tím)'
              : 'Type 3 (Xanh)';

      const imgs = await resolveFindingImagesForExport(f, 5);
      const imgHtml =
        imgs.length > 0
          ? imgs
              .map((img) => `<img src="${img.dataUrl}" width="110" style="border-radius:4px;margin:2px;" />`)
              .join('')
          : '<i>Không có ảnh</i>';

      sectionsHtml += `
        <tr style="page-break-inside: avoid;">
          <td style="text-align: center; font-weight: bold;">${escapeHtml(f.id)}</td>
          <td><b>${escapeHtml(f.equipment || '')}</b></td>
          <td>${escapeHtmlWithBreaks(f.findingDescription)}</td>
          <td style="text-align: center;">${imgHtml}</td>
          <td style="text-align: center; color: white; font-weight: bold; background-color: ${bg};">${label}</td>
          <td>${escapeHtmlWithBreaks(f.recommendation || '—')}</td>
        </tr>`;
    }
    sectionsHtml += '</table>';
  }

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(report.title)}</title>
  <style>
    @media print {
      body { padding: 8px !important; }
      table { page-break-inside: auto; }
      tr { page-break-inside: avoid; }
    }
  </style>
</head>
<body style="font-family: Arial, sans-serif; padding: 20px; color: #0f172a; background: #ffffff;">
  <h1 style="color: #0f172a; text-align: center; margin-bottom: 6px;">SUN GROUP - SUN WORLD ${escapeHtml(report.unit)}</h1>
  <h3 style="color: #d97706; text-align: center; margin-top: 0;">BÁO CÁO KIỂM TRA AN TOÀN TRÒ CHƠI (RIDE SAFETY INSPECTION)</h3>
  <p style="text-align: center;"><b>Báo cáo:</b> ${escapeHtml(report.title)} | <b>Ngày:</b> ${escapeHtml(report.date)} | <b>Thanh tra:</b> ${escapeHtml(report.inspectorName)}</p>
  <div style="background-color: #f1f5f9; padding: 12px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #cbd5e1;">
    <b>TỔNG HỢP:</b> Tổng phát hiện: <b>${findings.length}</b> |
    <span style="color: #dc2626;">Type 1: <b>${t1}</b></span> |
    <span style="color: #d97706;">Type 2: <b>${t2}</b></span> |
    <span style="color: #2563eb;">Type 3: <b>${t3}</b></span> |
    <span style="color: #7c3aed;">Theo dõi: <b>${fu}</b></span>
  </div>
  ${sectionsHtml || '<p style="text-align:center;color:#64748b;">Chưa có phát hiện nào trong báo cáo này.</p>'}
</body>
</html>`;
}

/**
 * Fixed Word (.doc) export: supports both TYPE 1/2/3/THEO DÕI and legacy P1/P2/P3!
 */
export async function exportReportWord(
  report: InspectionReport,
  areas: InspectionArea[],
  findings: InspectionFinding[],
  destination: SaveDestination = 'SAF'
): Promise<{ saved: boolean; cancelled?: boolean; message: string }> {
  const docHtml = await buildPrintableReportHtml(report, areas, findings);
  const bytes = new TextEncoder().encode('\uFEFF' + docHtml);
  const safeTitle = sanitizeFileName(report.title, 'RideReport');
  return deliverExportedFile({
    bytes,
    fileName: `${safeTitle}.doc`,
    mimeType: 'application/msword',
    destination,
    shareTitle: `Báo cáo Word - ${report.title}`,
  });
}

export async function exportReportPhotosZip(
  report: InspectionReport,
  findings: InspectionFinding[],
  destination: SaveDestination = 'SAF'
): Promise<{ saved: boolean; cancelled?: boolean; message: string }> {
  const zip = new JSZip();
  const safeTitle = sanitizeFileName(report.title, 'RideReport');
  const rootFolder = zip.folder(safeTitle) || zip;
  let count = 0;

  for (const f of findings) {
    const areaFolderName = sanitizeFileName(f.areaName || 'General', 'General');
    const areaFolder = rootFolder.folder(areaFolderName);
    const imgs = await resolveFindingImagesForExport(f, 0);
    imgs.forEach((img, idx) => {
      const ext = img.extension === 'png' ? 'png' : 'jpg';
      areaFolder?.file(`${f.id}_photo_${idx + 1}.${ext}`, img.base64, { base64: true });
      count++;
    });
  }

  if (count === 0) {
    return { saved: false, message: 'Không có ảnh nào trong báo cáo này để xuất ZIP.' };
  }

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return deliverExportedFile({
    bytes,
    fileName: `${safeTitle}_Photos.zip`,
    mimeType: 'application/zip',
    destination,
    shareTitle: `Ảnh hiện trường - ${report.title}`,
  });
}

export async function exportSingleReportPackageZip(
  report: InspectionReport,
  areas: InspectionArea[],
  findings: InspectionFinding[],
  profile: UserProfile,
  destination: SaveDestination = 'SAF'
): Promise<{ saved: boolean; cancelled?: boolean; message: string }> {
  const zip = new JSZip();
  const dateCompact = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const safeTitle = sanitizeFileName(report.title, 'RideReport');

  const excelBytes = await generateExcelBytes(report, areas, findings);
  zip.file(`${safeTitle}_${dateCompact}.xlsx`, excelBytes);

  // Build portable JSON with ALL embedded photos aligned 1-to-1 with PhotoRecord metadata
  const portableFindings = [];
  const thumbsFolder = zip.folder('Thumbnails');
  for (const f of findings) {
    const portablePhotos = [];
    let firstThumb = '';
    if (f.photos && f.photos.length > 0) {
      for (let idx = 0; idx < f.photos.length; idx++) {
        const p = f.photos[idx];
        const loaded = await readPhotoAsBase64(p);
        if (loaded) {
          if (!firstThumb) firstThumb = loaded.dataUrl;
          const ext = loaded.extension === 'png' ? 'png' : 'jpg';
          thumbsFolder?.file(`${f.id}_photo_${idx + 1}.${ext}`, loaded.base64, { base64: true });
        }
        portablePhotos.push({
          ...p,
          originalDataUrl: loaded?.dataUrl || '',
          thumbnail: loaded?.dataUrl || '',
        });
      }
    } else if (f.thumbnail) {
      firstThumb = f.thumbnail;
    }
    portableFindings.push({
      ...f,
      thumbnail: firstThumb,
      photos: portablePhotos,
    });
  }

  const backupJson = {
    version: '2.0-secure-architecture',
    exportedAt: new Date().toISOString(),
    profile,
    reports: [report],
    areas,
    findings: portableFindings,
  };
  zip.file(`Backup_${safeTitle}_${dateCompact}.json`, JSON.stringify(backupJson, null, 2));

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return deliverExportedFile({
    bytes,
    fileName: `RideReport_${dateCompact}_${safeTitle}.zip`,
    mimeType: 'application/zip',
    destination,
    shareTitle: `Trọn gói báo cáo - ${report.title}`,
  });
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeHtmlWithBreaks(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, '<br/>');
}
