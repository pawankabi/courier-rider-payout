import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DeliveryEntry, Rider, UserRateConfig } from '../types';
import { formatDateDisplay } from './formatters';
import { exportFileNativelyOrWeb } from './fileExporter';

export interface PDFReportOptions {
  title?: string;
  riderFilterName: string;
  startDate: string;
  endDate: string;
  entries: DeliveryEntry[];
  advanceAmount?: number;
  advanceDate?: string;
  bonusIncentive?: number;
  paymentMode?: string;
  paymentUtr?: string;
  isSettlementReceipt?: boolean;
  riders?: Rider[];
  userRateConfig?: UserRateConfig;
  hubIncentivesEnabled?: boolean;
  hubName?: string;
  isVerifiedHub?: boolean;
}

function getDayOfWeek(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const d = new Date(year, month - 1, day);
    return d.toLocaleDateString('en-IN', { weekday: 'short' });
  } catch {
    return '';
  }
}

/**
 * Renders the top dark header banner onto a high-DPI offscreen canvas so
 * Unicode Devanagari Hindi hub names render cleanly (no Helvetica mojibake)
 * and the [Verified Logistics Hub] badge never overlaps the hub name.
 */
function drawPayoutHeaderBanner(
  doc: jsPDF,
  pageWidth: number,
  hubName: string,
  isVerifiedHub: boolean,
  headerSub: string
): void {
  const bannerH = 78;
  try {
    if (typeof document !== 'undefined') {
      const scale = 3;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(pageWidth * scale);
      canvas.height = Math.round(bannerH * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        const fontFamily =
          "-apple-system, BlinkMacSystemFont, 'Noto Sans Devanagari', 'Noto Sans', 'Segoe UI', Roboto, Arial, sans-serif";

        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, pageWidth, bannerH);

        ctx.textBaseline = 'top';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 15.5px ${fontFamily}`;
        ctx.fillText('COURIER RIDER PAYOUT & DELIVERY REPORT', 36, 14);

        // Hub Name + Verified Badge with measured spacing (never overlaps)
        ctx.font = `700 10.5px ${fontFamily}`;
        ctx.fillStyle = '#F8FAFC';
        const safeHub = String(hubName || 'Courier Delivery Hub').trim();
        ctx.fillText(safeHub, 36, 36);
        const hubMeasuredW = ctx.measureText(safeHub).width;

        if (isVerifiedHub) {
          const badgeText = '✓ Verified Logistics Hub';
          ctx.font = `700 8.5px ${fontFamily}`;
          const badgeW = ctx.measureText(badgeText).width + 14;
          const maxRight = pageWidth - 36;
          const badgeX = Math.min(36 + hubMeasuredW + 10, maxRight - badgeW);
          const badgeY = 34.5;

          ctx.fillStyle = 'rgba(29, 155, 240, 0.18)';
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          if (typeof (ctx as any).roundRect === 'function') {
            (ctx as any).roundRect(badgeX, badgeY, badgeW, 14.5, 4);
          } else {
            ctx.rect(badgeX, badgeY, badgeW, 14.5);
          }
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#38BDF8';
          ctx.fillText(badgeText, badgeX + 7, badgeY + 2.5);
        }

        ctx.font = `400 8.5px ${fontFamily}`;
        ctx.fillStyle = '#CBD5E1';
        ctx.fillText(headerSub, 36, 56);

        const imgData = canvas.toDataURL('image/png');
        doc.addImage(imgData, 'PNG', 0, 0, pageWidth, bannerH);
        return;
      }
    }
  } catch (err) {
    console.warn('Fallback vector header banner:', err);
  }

  // Fallback ASCII-safe vector rendering
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, bannerH, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15.5);
  doc.setFont('helvetica', 'bold');
  doc.text('COURIER RIDER PAYOUT & DELIVERY REPORT', 36, 26);
  const asciiHub = String(hubName || 'Courier Delivery Hub').replace(/[^\x20-\x7E]/g, '').trim() || 'Courier Delivery Hub';
  doc.setFontSize(10);
  doc.text(asciiHub, 36, 44);
  if (isVerifiedHub) {
    const hubW = doc.getTextWidth(asciiHub);
    doc.setTextColor(56, 189, 248);
    doc.setFontSize(8.5);
    doc.text('[Verified Logistics Hub]', 36 + hubW + 8, 44);
  }
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225);
  doc.text(headerSub, 36, 60);
}

export async function generatePayoutPDF(options: PDFReportOptions): Promise<void> {
  const {
    riderFilterName,
    startDate,
    endDate,
    entries,
    advanceAmount = 0,
    advanceDate,
    bonusIncentive = 0,
    paymentMode,
    paymentUtr,
    riders = [],
    userRateConfig,
    hubName,
    isVerifiedHub = false,
  } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Brand Palette
  const primaryColor: [number, number, number] = [15, 23, 42]; // Slate 900
  const accentColor: [number, number, number] = [37, 99, 235]; // Blue 600

  // 1. Determine Hub-level rate config & incentive plan status
  const defaultBaseRate = userRateConfig?.defaultBaseRate ?? 13;
  const defaultIncentiveRate = userRateConfig?.defaultIncentiveRate ?? 2;
  const hubIncentiveActive =
    options.hubIncentivesEnabled !== undefined
      ? options.hubIncentivesEnabled
      : (userRateConfig?.incentivesEnabled !== false);

  // 2. Map assigned sequence and rider lookup
  const riderOrderMap = new Map<string, number>();
  const riderObjMap = new Map<string, Rider>();
  if (riders && riders.length > 0) {
    riders.forEach((r, idx) => {
      riderOrderMap.set(r.id, idx);
      riderObjMap.set(r.id, r);
    });
  }

  // 3. Determine unique riders present in entries
  const distinctRiderIds = Array.from(new Set(entries.map((e) => e.riderId)));

  distinctRiderIds.sort((idA, idB) => {
    const orderA = riderOrderMap.has(idA) ? riderOrderMap.get(idA)! : 999999;
    const orderB = riderOrderMap.has(idB) ? riderOrderMap.get(idB)! : 999999;
    if (orderA !== orderB) return orderA - orderB;
    const nameA = entries.find((e) => e.riderId === idA)?.riderName || '';
    const nameB = entries.find((e) => e.riderId === idB)?.riderName || '';
    return nameA.localeCompare(nameB);
  });

  // Calculate overall totals (null-safe numeric coercion)
  const totalParcels = entries.reduce((sum, e) => sum + (Number(e?.parcels) || 0), 0);
  const totalBase = entries.reduce((sum, e) => sum + (Number(e?.baseAmount) || 0), 0);
  const totalIncentive = entries.reduce((sum, e) => sum + (Number(e?.incentiveAmount) || 0), 0);
  const deliveryTotal = entries.reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);
  const safeBonus = Math.max(0, Number(bonusIncentive) || 0);
  const grandTotal = deliveryTotal + safeBonus;
  const safeAdvance = Number(advanceAmount) || 0;
  const finalNetTotal = Math.max(0, grandTotal - safeAdvance);
  const totalPaid = entries.filter((e) => e?.status === 'Paid').reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);
  const totalUnpaid = entries.filter((e) => e?.status === 'Unpaid').reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);

  // Helper to determine if a specific rider should have the "Incentive" column visible
  const shouldShowRiderIncentive = (rId?: string, rEntries: DeliveryEntry[] = []): { show: boolean; baseRate: number; incentiveRate: number } => {
    const rObj = rId ? riderObjMap.get(rId) : undefined;
    const baseRate = typeof rObj?.baseRate === 'number' ? rObj.baseRate : (rEntries[0]?.baseRate ?? defaultBaseRate);
    const incentiveRate = typeof rObj?.incentiveRate === 'number' ? rObj.incentiveRate : (rEntries[0]?.incentiveRate ?? defaultIncentiveRate);

    // Rule:
    // CASE A: Hub's Incentive Plan is ACTIVE -> ALWAYS keep "Incentive" column
    // CASE B: Hub's Incentive Plan is INACTIVE -> REMOVE column completely, UNLESS:
    //         Rider assigned custom incentive rate > 0 OR received incentive in this period
    const riderHasCustomIncentive = typeof rObj?.incentiveRate === 'number' && rObj.incentiveRate > 0 && rObj.incentiveEnabled !== false;
    const riderEarnedIncentive = rEntries.some((e) => e.hasIncentive && e.incentiveAmount > 0);

    const show = hubIncentiveActive || riderHasCustomIncentive || riderEarnedIncentive;
    return { show, baseRate, incentiveRate };
  };

  // =========================================================================
  // SCENARIO 1: SINGLE RIDER (or Specific Rider Settlement Receipt)
  // =========================================================================
  if (distinctRiderIds.length <= 1) {
    const riderId = distinctRiderIds[0];
    const riderObj = riderId ? riderObjMap.get(riderId) : undefined;
    const singleRiderName = riderObj?.name || entries[0]?.riderName || riderFilterName;
    const singleRiderPhone = riderObj?.phone || entries[0]?.riderPhone || '';

    const { show: showIncentiveCol, baseRate: effBaseRate, incentiveRate: effIncentiveRate } =
      shouldShowRiderIncentive(riderId, entries);

    // Header Banner (High-DPI Unicode Hindi safe + non-overlapping Verified badge)
    const effHubName = hubName || userRateConfig?.hubSignature || 'Courier Delivery Hub';
    const headerSub = showIncentiveCol
      ? `Official Delivery Logistics Hub Statement • Base Rate: Rs. ${effBaseRate} | Incentive: Rs. ${effIncentiveRate}`
      : `Official Delivery Logistics Hub Statement • Base Rate: Rs. ${effBaseRate}`;
    drawPayoutHeaderBanner(doc, pageWidth, effHubName, isVerifiedHub, headerSub);

    // Meta block
    doc.setTextColor(51, 65, 85);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Generated On: ${new Date().toLocaleString('en-IN')}`, 36, 94);
    doc.text(`Period: ${formatDateDisplay(startDate)} to ${formatDateDisplay(endDate)}`, 36, 108);

    const riderDisplay = singleRiderPhone
      ? `${singleRiderName} (Phone: ${singleRiderPhone})`
      : singleRiderName;
    doc.text(`Rider: ${riderDisplay}`, 36, 122);

    let metaY = 136;
    if (safeBonus > 0) {
      doc.text(`Additional Bonus / Incentive: +Rs. ${safeBonus.toLocaleString('en-IN')}`, 36, metaY);
      metaY += 12;
    }
    if (advanceAmount > 0) {
      const advDateText = advanceDate ? ` (Date: ${formatDateDisplay(advanceDate)})` : '';
      doc.text(`Advance Deducted: Rs. ${advanceAmount.toLocaleString('en-IN')}${advDateText}`, 36, metaY);
      metaY += 12;
    }
    if (paymentMode || paymentUtr) {
      const payText = `Payment Info: ${paymentMode || 'CASH'}${paymentUtr ? ` | UTR / Ref: ${paymentUtr}` : ''}`;
      doc.text(payText, 36, metaY);
      metaY += 12;
    }

    // KPI Summary Card Block
    const rawNet = grandTotal - advanceAmount;
    const isRiderDeficit = rawNet < 0;
    const startY = Math.max(138, metaY + 6);
    const kpis = advanceAmount > 0
      ? [
          { label: 'TOTAL PARCELS', value: `${totalParcels.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'GROSS TOTAL', value: `Rs. ${grandTotal.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'ADVANCE DEDUCTED', value: `-Rs. ${advanceAmount.toLocaleString('en-IN')}`, color: [185, 28, 28] as [number, number, number] },
          isRiderDeficit
            ? { label: 'YOU OWE HUB / DEBT', value: `-Rs. ${Math.abs(rawNet).toLocaleString('en-IN')}`, color: [185, 28, 28] as [number, number, number] }
            : { label: 'FINAL NET TOTAL', value: `Rs. ${rawNet.toLocaleString('en-IN')}`, color: [16, 122, 68] as [number, number, number] },
        ]
      : showIncentiveCol
      ? [
          { label: 'TOTAL PARCELS', value: `${totalParcels.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'BASE PAYOUT', value: `Rs. ${totalBase.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'INCENTIVES', value: `Rs. ${totalIncentive.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'GRAND TOTAL', value: `Rs. ${grandTotal.toLocaleString('en-IN')}`, color: [37, 99, 235] as [number, number, number] },
        ]
      : [
          { label: 'TOTAL PARCELS', value: `${totalParcels.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'BASE RATE', value: `Rs. ${effBaseRate}/pkt`, color: [15, 23, 42] as [number, number, number] },
          { label: 'TOTAL BASE PAY', value: `Rs. ${totalBase.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
          { label: 'GRAND TOTAL', value: `Rs. ${grandTotal.toLocaleString('en-IN')}`, color: [37, 99, 235] as [number, number, number] },
        ];

    const cardW = (pageWidth - 72 - 36) / kpis.length;
    const cardH = 46;

    kpis.forEach((kpi, idx) => {
      const x = 36 + idx * (cardW + 12);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, startY, cardW, cardH, 4, 4, 'FD');

      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(100, 116, 139);
      doc.text(kpi.label, x + 8, startY + 16);

      doc.setFontSize(11.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(kpi.color[0], kpi.color[1], kpi.color[2]);
      doc.text(kpi.value, x + 8, startY + 36);
    });

    // Secondary settlement summary text
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const statusText = isRiderDeficit
      ? `Settlement Status: Advance deficit of Rs. ${Math.abs(rawNet).toLocaleString('en-IN')} remaining due to Hub  |  Total Delivery Days: ${entries.length}`
      : `Settlement Status: Paid Rs. ${totalPaid.toLocaleString('en-IN')}  |  Unpaid Rs. ${totalUnpaid.toLocaleString('en-IN')}  |  Total Delivery Days: ${entries.length}`;
    doc.text(statusText, 36, startY + cardH + 18);

    // SORT ASCENDING CHRONOLOGICALLY: Oldest to Newest (null-safe date string)
    const sortedEntries = [...entries].sort((a, b) => String(a?.date || '').localeCompare(String(b?.date || '')));

    // Dynamic Columns depending on showIncentiveCol
    let headRow: string[];
    let tableRows: string[][];
    let footRow: any[];
    let columnStyles: Record<number, any>;

    if (showIncentiveCol) {
      headRow = ['#', 'Date', 'Day', 'Parcels', 'Rate', 'Base Pay', 'Incentive', 'Total Pay', 'Status'];
      tableRows = sortedEntries.map((entry, index) => {
        const dayName = getDayOfWeek(entry?.date || '');
        const bRate = Number(entry?.baseRate) || effBaseRate;
        const pCount = Number(entry?.parcels) || 0;
        const bAmt = Number(entry?.baseAmount) || 0;
        const iAmt = Number(entry?.incentiveAmount) || 0;
        const tEarn = Number(entry?.totalEarnings) || 0;
        return [
          (index + 1).toString(),
          formatDateDisplay(entry?.date || ''),
          dayName,
          pCount.toString(),
          `Rs. ${bRate}`,
          `Rs. ${bAmt.toLocaleString('en-IN')}`,
          entry?.hasIncentive ? `+Rs. ${iAmt.toLocaleString('en-IN')} (Yes)` : 'Rs. 0 (No)',
          `Rs. ${tEarn.toLocaleString('en-IN')}`,
          String(entry?.status || 'Unpaid'),
        ];
      });
      footRow = [
        { content: `TOTAL (${sortedEntries.length} Days)`, colSpan: 2, styles: { halign: 'left' } },
        '',
        `${totalParcels} pkts`,
        '',
        `Rs. ${totalBase.toLocaleString('en-IN')}`,
        `+Rs. ${totalIncentive.toLocaleString('en-IN')}`,
        `Rs. ${grandTotal.toLocaleString('en-IN')}`,
        totalUnpaid > 0 ? `Unpaid: Rs. ${totalUnpaid.toLocaleString('en-IN')}` : 'All Paid',
      ];
      columnStyles = {
        0: { halign: 'center', cellWidth: 22 },
        1: { halign: 'center', cellWidth: 68 },
        2: { halign: 'center', cellWidth: 35 },
        3: { halign: 'center', cellWidth: 50 },
        4: { halign: 'right', cellWidth: 42 },
        5: { halign: 'right', cellWidth: 62 },
        6: { halign: 'center', cellWidth: 74 },
        7: { halign: 'right', fontStyle: 'bold', cellWidth: 70 },
        8: { halign: 'center', cellWidth: 55 },
      };
    } else {
      // Incentive column completely REMOVED
      headRow = ['#', 'Date', 'Day', 'Parcels', 'Rate', 'Base Pay', 'Total Pay', 'Status'];
      tableRows = sortedEntries.map((entry, index) => {
        const dayName = getDayOfWeek(entry?.date || '');
        const bRate = Number(entry?.baseRate) || effBaseRate;
        const pCount = Number(entry?.parcels) || 0;
        const bAmt = Number(entry?.baseAmount) || 0;
        const tEarn = Number(entry?.totalEarnings) || 0;
        return [
          (index + 1).toString(),
          formatDateDisplay(entry?.date || ''),
          dayName,
          pCount.toString(),
          `Rs. ${bRate}`,
          `Rs. ${bAmt.toLocaleString('en-IN')}`,
          `Rs. ${tEarn.toLocaleString('en-IN')}`,
          String(entry?.status || 'Unpaid'),
        ];
      });
      footRow = [
        { content: `TOTAL (${sortedEntries.length} Days)`, colSpan: 2, styles: { halign: 'left' } },
        '',
        `${totalParcels} pkts`,
        '',
        `Rs. ${totalBase.toLocaleString('en-IN')}`,
        `Rs. ${grandTotal.toLocaleString('en-IN')}`,
        totalUnpaid > 0 ? `Unpaid: Rs. ${totalUnpaid.toLocaleString('en-IN')}` : 'All Paid',
      ];
      columnStyles = {
        0: { halign: 'center', cellWidth: 25 },
        1: { halign: 'center', cellWidth: 78 },
        2: { halign: 'center', cellWidth: 40 },
        3: { halign: 'center', cellWidth: 55 },
        4: { halign: 'right', cellWidth: 48 },
        5: { halign: 'right', cellWidth: 75 },
        6: { halign: 'right', fontStyle: 'bold', cellWidth: 80 },
        7: { halign: 'center', cellWidth: 65 },
      };
    }

    autoTable(doc, {
      startY: startY + cardH + 26,
      head: [headRow],
      body: tableRows,
      foot: [footRow],
      theme: 'grid',
      headStyles: {
        fillColor: accentColor,
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center',
        cellPadding: 4.5,
      },
      bodyStyles: {
        fontSize: 7.5,
        textColor: [30, 41, 59],
        cellPadding: 4,
      },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center',
        cellPadding: 4.5,
      },
      columnStyles,
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      margin: { left: 36, right: 36 },
    });

    // Summary box below the table
    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || (startY + cardH + 200);
    let summaryY = finalY + 14;
    if (summaryY + 95 > pageHeight - 35) {
      doc.addPage();
      summaryY = 40;
    }

    const boxW = 248;
    const hasBonusRow = safeBonus > 0;
    const hasAdvRow = advanceAmount > 0;
    const boxH = 52 + (hasBonusRow ? 18 : 0) + (hasAdvRow ? 24 : 0);
    const boxX = pageWidth - 36 - boxW;

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(boxX, summaryY, boxW, boxH, 4, 4, 'FD');

    let rowY = summaryY + 16;
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Gross Delivery Total:', boxX + 12, rowY);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`Rs. ${deliveryTotal.toLocaleString('en-IN')}`, boxX + boxW - 12, rowY, { align: 'right' });

    if (hasBonusRow) {
      rowY += 16;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(16, 122, 68);
      doc.text('Additional Bonus / Incentive:', boxX + 12, rowY);
      doc.setFont('helvetica', 'bold');
      doc.text(`+ Rs. ${safeBonus.toLocaleString('en-IN')}`, boxX + boxW - 12, rowY, { align: 'right' });
    }

    if (hasAdvRow) {
      rowY += 16;
      const advDateText = advanceDate ? ` (${formatDateDisplay(advanceDate)})` : '';
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(185, 28, 28);
      doc.text(`Advance Deducted${advDateText}:`, boxX + 12, rowY);
      doc.setFont('helvetica', 'bold');
      doc.text(`- Rs. ${advanceAmount.toLocaleString('en-IN')}`, boxX + boxW - 12, rowY, { align: 'right' });
    }

    rowY += 10;
    doc.setDrawColor(203, 213, 225);
    doc.line(boxX + 10, rowY, boxX + boxW - 10, rowY);

    rowY += 16;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    if (hasAdvRow && isRiderDeficit) {
      doc.setTextColor(185, 28, 28);
      doc.text('Final Net Due (From Rider):', boxX + 12, rowY);
      doc.text(`- Rs. ${Math.abs(rawNet).toLocaleString('en-IN')}`, boxX + boxW - 12, rowY, { align: 'right' });
    } else if (hasAdvRow) {
      doc.setTextColor(16, 122, 68);
      doc.text('Final Net Total:', boxX + 12, rowY);
      doc.text(`Rs. ${finalNetTotal.toLocaleString('en-IN')}`, boxX + boxW - 12, rowY, { align: 'right' });
    } else {
      doc.setTextColor(37, 99, 235);
      doc.text('Final Net Total:', boxX + 12, rowY);
      doc.text(`Rs. ${grandTotal.toLocaleString('en-IN')}`, boxX + boxW - 12, rowY, { align: 'right' });
    }

    // Signatures
    const sigY = summaryY + boxH + 16;
    if (sigY + 20 <= pageHeight - 35) {
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text('Rider Signature: _______________________', 36, sigY + 12);
      doc.text('Hub In-Charge Signature: _______________________', pageWidth - 36, sigY + 12, { align: 'right' });
    }
  } else {
    // =========================================================================
    // SCENARIO 2: MULTI-RIDER REPORT (Roster + Chronological Daily Breakdowns)
    // =========================================================================
    const hasAnyIncentiveInReport =
      hubIncentiveActive ||
      entries.some((e) => e.hasIncentive && e.incentiveAmount > 0) ||
      distinctRiderIds.some((id) => {
        const r = riderObjMap.get(id);
        return r && typeof r.incentiveRate === 'number' && r.incentiveRate > 0 && r.incentiveEnabled !== false;
      });

    // Header Banner (High-DPI Unicode Hindi safe + non-overlapping Verified badge)
    const effHubName = hubName || userRateConfig?.hubSignature || 'Courier Delivery Hub';
    const multiHeaderSub = hasAnyIncentiveInReport
      ? `Official Delivery Logistics Hub Statement • Base Rate: Rs. ${defaultBaseRate} | Incentive: Rs. ${defaultIncentiveRate}`
      : `Official Delivery Logistics Hub Statement • Base Rate: Rs. ${defaultBaseRate}`;
    drawPayoutHeaderBanner(doc, pageWidth, effHubName, isVerifiedHub, multiHeaderSub);

    // Meta block
    doc.setTextColor(51, 65, 85);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Generated On: ${new Date().toLocaleString('en-IN')}`, 36, 94);
    doc.text(`Period: ${formatDateDisplay(startDate)} to ${formatDateDisplay(endDate)}`, 36, 108);
    doc.text(`Rider Scope: ${riderFilterName} (${distinctRiderIds.length} Delivery Boys in Assigned Order)`, 36, 122);

    // 4 Hub KPI Summary Cards
    const startY = 138;
    const cardW = (pageWidth - 72 - 36) / 4;
    const cardH = 46;

    const kpis = [
      { label: 'TOTAL HUB PARCELS', value: `${totalParcels.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
      { label: 'BASE PAYOUT', value: `Rs. ${totalBase.toLocaleString('en-IN')}`, color: [15, 23, 42] as [number, number, number] },
      { label: hasAnyIncentiveInReport ? 'TOTAL INCENTIVES' : 'TOTAL RIDERS', value: hasAnyIncentiveInReport ? `Rs. ${totalIncentive.toLocaleString('en-IN')}` : `${distinctRiderIds.length}`, color: [15, 23, 42] as [number, number, number] },
      { label: 'HUB GRAND TOTAL', value: `Rs. ${grandTotal.toLocaleString('en-IN')}`, color: [37, 99, 235] as [number, number, number] },
    ];

    kpis.forEach((kpi, idx) => {
      const x = 36 + idx * (cardW + 12);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, startY, cardW, cardH, 4, 4, 'FD');

      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(100, 116, 139);
      doc.text(kpi.label, x + 8, startY + 16);

      doc.setFontSize(11.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(kpi.color[0], kpi.color[1], kpi.color[2]);
      doc.text(kpi.value, x + 8, startY + 36);
    });

    // Secondary settlement summary text
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Hub Settlement Status: Total Paid: Rs. ${totalPaid.toLocaleString('en-IN')}  |  Unpaid: Rs. ${totalUnpaid.toLocaleString('en-IN')}  |  Total Delivery Records: ${entries.length}`,
      36,
      startY + cardH + 18
    );

    // Section title for Roster Table
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('RIDER PAYOUT ROSTER (ASSIGNED SEQUENCE ORDER)', 36, startY + cardH + 34);

    // Master Roster Table Rows
    let rosterHead: string[];
    let rosterRows: string[][];
    let rosterFoot: any[];
    let rosterColumnStyles: Record<number, any>;

    if (hasAnyIncentiveInReport) {
      rosterHead = ['#', 'Rider Name', 'Phone', 'Days', 'Parcels', 'Base Pay', 'Incentives', 'Gross Total', 'Status'];
      rosterRows = distinctRiderIds.map((riderId, index) => {
        const rEntries = entries.filter((e) => e.riderId === riderId);
        const rParcels = rEntries.reduce((sum, e) => sum + (Number(e?.parcels) || 0), 0);
        const rBase = rEntries.reduce((sum, e) => sum + (Number(e?.baseAmount) || 0), 0);
        const rInc = rEntries.reduce((sum, e) => sum + (Number(e?.incentiveAmount) || 0), 0);
        const rGross = rEntries.reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);
        const rUnpaid = rEntries.filter((e) => e?.status === 'Unpaid').reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);

        const rObj = riderObjMap.get(riderId);
        const rName = rObj?.name || rEntries[0]?.riderName || 'Rider';
        const rPhone = rObj?.phone || rEntries[0]?.riderPhone || 'N/A';

        return [
          (index + 1).toString(),
          rName,
          rPhone,
          `${rEntries.length} Days`,
          rParcels.toLocaleString('en-IN'),
          `Rs. ${rBase.toLocaleString('en-IN')}`,
          `+Rs. ${rInc.toLocaleString('en-IN')}`,
          `Rs. ${rGross.toLocaleString('en-IN')}`,
          rUnpaid > 0 ? `Unpaid: Rs. ${rUnpaid.toLocaleString('en-IN')}` : 'Fully Paid',
        ];
      });
      rosterFoot = [
        { content: `TOTAL (${distinctRiderIds.length} Riders)`, colSpan: 2, styles: { halign: 'left' } },
        '',
        `${entries.length} Entries`,
        totalParcels.toLocaleString('en-IN'),
        `Rs. ${totalBase.toLocaleString('en-IN')}`,
        `+Rs. ${totalIncentive.toLocaleString('en-IN')}`,
        `Rs. ${grandTotal.toLocaleString('en-IN')}`,
        totalUnpaid > 0 ? `Unpaid: Rs. ${totalUnpaid.toLocaleString('en-IN')}` : 'All Paid',
      ];
      rosterColumnStyles = {
        0: { halign: 'center', cellWidth: 22 },
        1: { halign: 'left', fontStyle: 'bold', cellWidth: 105 },
        2: { halign: 'center', cellWidth: 68 },
        3: { halign: 'center', cellWidth: 38 },
        4: { halign: 'center', cellWidth: 48 },
        5: { halign: 'right', cellWidth: 60 },
        6: { halign: 'right', cellWidth: 56 },
        7: { halign: 'right', fontStyle: 'bold', cellWidth: 68 },
        8: { halign: 'center', cellWidth: 58 },
      };
    } else {
      // Remove Incentives column from Roster table
      rosterHead = ['#', 'Rider Name', 'Phone', 'Days', 'Parcels', 'Base Pay', 'Gross Total', 'Status'];
      rosterRows = distinctRiderIds.map((riderId, index) => {
        const rEntries = entries.filter((e) => e.riderId === riderId);
        const rParcels = rEntries.reduce((sum, e) => sum + (Number(e?.parcels) || 0), 0);
        const rBase = rEntries.reduce((sum, e) => sum + (Number(e?.baseAmount) || 0), 0);
        const rGross = rEntries.reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);
        const rUnpaid = rEntries.filter((e) => e?.status === 'Unpaid').reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);

        const rObj = riderObjMap.get(riderId);
        const rName = rObj?.name || rEntries[0]?.riderName || 'Rider';
        const rPhone = rObj?.phone || rEntries[0]?.riderPhone || 'N/A';

        return [
          (index + 1).toString(),
          rName,
          rPhone,
          `${rEntries.length} Days`,
          rParcels.toLocaleString('en-IN'),
          `Rs. ${rBase.toLocaleString('en-IN')}`,
          `Rs. ${rGross.toLocaleString('en-IN')}`,
          rUnpaid > 0 ? `Unpaid: Rs. ${rUnpaid.toLocaleString('en-IN')}` : 'Fully Paid',
        ];
      });
      rosterFoot = [
        { content: `TOTAL (${distinctRiderIds.length} Riders)`, colSpan: 2, styles: { halign: 'left' } },
        '',
        `${entries.length} Entries`,
        totalParcels.toLocaleString('en-IN'),
        `Rs. ${totalBase.toLocaleString('en-IN')}`,
        `Rs. ${grandTotal.toLocaleString('en-IN')}`,
        totalUnpaid > 0 ? `Unpaid: Rs. ${totalUnpaid.toLocaleString('en-IN')}` : 'All Paid',
      ];
      rosterColumnStyles = {
        0: { halign: 'center', cellWidth: 25 },
        1: { halign: 'left', fontStyle: 'bold', cellWidth: 120 },
        2: { halign: 'center', cellWidth: 74 },
        3: { halign: 'center', cellWidth: 42 },
        4: { halign: 'center', cellWidth: 54 },
        5: { halign: 'right', cellWidth: 68 },
        6: { halign: 'right', fontStyle: 'bold', cellWidth: 75 },
        7: { halign: 'center', cellWidth: 65 },
      };
    }

    autoTable(doc, {
      startY: startY + cardH + 42,
      head: [rosterHead],
      body: rosterRows,
      foot: [rosterFoot],
      theme: 'grid',
      headStyles: {
        fillColor: accentColor,
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center',
        cellPadding: 4,
      },
      bodyStyles: {
        fontSize: 7.5,
        textColor: [30, 41, 59],
        cellPadding: 4,
      },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center',
        cellPadding: 4,
      },
      columnStyles: rosterColumnStyles,
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      margin: { left: 36, right: 36 },
    });

    // Helper text below roster
    const rosterFinalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || (startY + cardH + 160);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 116, 139);
    doc.text('Individual day-by-day chronological statements for each rider are detailed on the following pages.', 36, rosterFinalY + 16);

    // =========================================================================
    // DETAILED INDIVIDUAL RIDER SECTIONS (In Strict Assigned Sequence Order)
    // =========================================================================
    let currentY = 40;

    distinctRiderIds.forEach((riderId, riderIndex) => {
      const rEntries = entries
        .filter((e) => e.riderId === riderId)
        .sort((a, b) => String(a?.date || '').localeCompare(String(b?.date || '')));

      const rParcels = rEntries.reduce((sum, e) => sum + (Number(e?.parcels) || 0), 0);
      const rBase = rEntries.reduce((sum, e) => sum + (Number(e?.baseAmount) || 0), 0);
      const rIncentive = rEntries.reduce((sum, e) => sum + (Number(e?.incentiveAmount) || 0), 0);
      const rGross = rEntries.reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);
      const rUnpaid = rEntries.filter((e) => e?.status === 'Unpaid').reduce((sum, e) => sum + (Number(e?.totalEarnings) || 0), 0);

      const rObj = riderObjMap.get(riderId);
      const riderName = rObj?.name || rEntries[0]?.riderName || `Rider ${riderIndex + 1}`;
      const riderPhone = rObj?.phone || rEntries[0]?.riderPhone || 'N/A';

      const { show: rShowIncentive, baseRate: rBaseRate, incentiveRate: rIncentiveRate } =
        shouldShowRiderIncentive(riderId, rEntries);

      if (riderIndex === 0) {
        doc.addPage();
        currentY = 40;
      } else {
        if (rEntries.length >= 6 || (pageHeight - currentY) < 260) {
          doc.addPage();
          currentY = 40;
        } else {
          currentY += 16;
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(1);
          doc.line(36, currentY, pageWidth - 36, currentY);

          doc.setFillColor(...accentColor);
          doc.circle(pageWidth / 2, currentY, 3, 'F');
          currentY += 16;
        }
      }

      // Rider Section Header Banner
      const bannerH = 32;
      doc.setFillColor(30, 41, 59); // Slate 800
      doc.roundedRect(36, currentY, pageWidth - 72, bannerH, 4, 4, 'F');

      doc.setFillColor(...accentColor);
      doc.roundedRect(36, currentY, 5, bannerH, 2, 2, 'F');

      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(255, 255, 255);
      doc.text(`RIDER #${riderIndex + 1} OF ${distinctRiderIds.length}: ${String(riderName).toUpperCase()}`, 48, currentY + 14);

      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(203, 213, 225);
      const rateNote = rShowIncentive
        ? `Rate: Rs. ${rBaseRate} + Rs. ${rIncentiveRate} Inc`
        : `Rate: Rs. ${rBaseRate}`;
      doc.text(
        `Phone: ${riderPhone}  •  ${rateNote}  •  ${rEntries.length} Active Days`,
        48,
        currentY + 25
      );

      doc.setFontSize(9.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(52, 211, 153); // Emerald 400
      doc.text(`Subtotal: Rs. ${rGross.toLocaleString('en-IN')}`, pageWidth - 48, currentY + 19, { align: 'right' });

      currentY += bannerH + 8;

      let subHead: string[];
      let subRows: string[][];
      let subFoot: any[];
      let subStyles: Record<number, any>;

      if (rShowIncentive) {
        subHead = ['#', 'Date', 'Day', 'Parcels', 'Rate', 'Base Pay', 'Incentive', 'Total Pay', 'Status'];
        subRows = rEntries.map((entry, idx) => {
          const dayName = getDayOfWeek(entry?.date || '');
          const bRate = Number(entry?.baseRate) || rBaseRate;
          const pCount = Number(entry?.parcels) || 0;
          const bAmt = Number(entry?.baseAmount) || 0;
          const iAmt = Number(entry?.incentiveAmount) || 0;
          const tEarn = Number(entry?.totalEarnings) || 0;
          return [
            (idx + 1).toString(),
            formatDateDisplay(entry?.date || ''),
            dayName,
            pCount.toString(),
            `Rs. ${bRate}`,
            `Rs. ${bAmt.toLocaleString('en-IN')}`,
            entry?.hasIncentive ? `+Rs. ${iAmt.toLocaleString('en-IN')} (Yes)` : 'Rs. 0 (No)',
            `Rs. ${tEarn.toLocaleString('en-IN')}`,
            String(entry?.status || 'Unpaid'),
          ];
        });
        subFoot = [
          { content: `TOTAL (${rEntries.length} Days)`, colSpan: 2, styles: { halign: 'left' } },
          '',
          `${rParcels} pkts`,
          '',
          `Rs. ${rBase.toLocaleString('en-IN')}`,
          `+Rs. ${rIncentive.toLocaleString('en-IN')}`,
          `Rs. ${rGross.toLocaleString('en-IN')}`,
          rUnpaid > 0 ? `Unpaid: Rs. ${rUnpaid.toLocaleString('en-IN')}` : 'All Paid',
        ];
        subStyles = {
          0: { halign: 'center', cellWidth: 22 },
          1: { halign: 'center', cellWidth: 68 },
          2: { halign: 'center', cellWidth: 35 },
          3: { halign: 'center', cellWidth: 50 },
          4: { halign: 'right', cellWidth: 42 },
          5: { halign: 'right', cellWidth: 62 },
          6: { halign: 'center', cellWidth: 74 },
          7: { halign: 'right', fontStyle: 'bold', cellWidth: 70 },
          8: { halign: 'center', cellWidth: 55 },
        };
      } else {
        subHead = ['#', 'Date', 'Day', 'Parcels', 'Rate', 'Base Pay', 'Total Pay', 'Status'];
        subRows = rEntries.map((entry, idx) => {
          const dayName = getDayOfWeek(entry?.date || '');
          const bRate = Number(entry?.baseRate) || rBaseRate;
          const pCount = Number(entry?.parcels) || 0;
          const bAmt = Number(entry?.baseAmount) || 0;
          const tEarn = Number(entry?.totalEarnings) || 0;
          return [
            (idx + 1).toString(),
            formatDateDisplay(entry?.date || ''),
            dayName,
            pCount.toString(),
            `Rs. ${bRate}`,
            `Rs. ${bAmt.toLocaleString('en-IN')}`,
            `Rs. ${tEarn.toLocaleString('en-IN')}`,
            String(entry?.status || 'Unpaid'),
          ];
        });
        subFoot = [
          { content: `TOTAL (${rEntries.length} Days)`, colSpan: 2, styles: { halign: 'left' } },
          '',
          `${rParcels} pkts`,
          '',
          `Rs. ${rBase.toLocaleString('en-IN')}`,
          `Rs. ${rGross.toLocaleString('en-IN')}`,
          rUnpaid > 0 ? `Unpaid: Rs. ${rUnpaid.toLocaleString('en-IN')}` : 'All Paid',
        ];
        subStyles = {
          0: { halign: 'center', cellWidth: 25 },
          1: { halign: 'center', cellWidth: 78 },
          2: { halign: 'center', cellWidth: 40 },
          3: { halign: 'center', cellWidth: 55 },
          4: { halign: 'right', cellWidth: 48 },
          5: { halign: 'right', cellWidth: 75 },
          6: { halign: 'right', fontStyle: 'bold', cellWidth: 80 },
          7: { halign: 'center', cellWidth: 65 },
        };
      }

      autoTable(doc, {
        startY: currentY,
        head: [subHead],
        body: subRows,
        foot: [subFoot],
        theme: 'grid',
        headStyles: {
          fillColor: accentColor,
          textColor: [255, 255, 255],
          fontSize: 8,
          fontStyle: 'bold',
          halign: 'center',
          cellPadding: 4,
        },
        bodyStyles: {
          fontSize: 7.5,
          textColor: [30, 41, 59],
          cellPadding: 4,
        },
        footStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontSize: 8,
          fontStyle: 'bold',
          halign: 'center',
          cellPadding: 4,
        },
        columnStyles: subStyles,
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        margin: { left: 36, right: 36 },
      });

      // Subtotal card below rider table
      const lastTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || (currentY + 100);
      let subY = lastTableY + 8;

      if (subY + 75 > pageHeight - 35) {
        doc.addPage();
        subY = 40;
      }

      const subBoxW = pageWidth - 72;
      const subBoxH = 44;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(36, subY, subBoxW, subBoxH, 4, 4, 'FD');

      const colCount = rShowIncentive ? 4 : 3;
      const colW = subBoxW / colCount;
      doc.setFontSize(7);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(100, 116, 139);

      doc.text('DELIVERED PARCELS', 44, subY + 13);
      doc.text('BASE EARNINGS', 44 + colW, subY + 13);
      if (rShowIncentive) {
        doc.text(`INCENTIVES (+Rs. ${rIncentiveRate})`, 44 + colW * 2, subY + 13);
        doc.text('RIDER GROSS TOTAL', 44 + colW * 3, subY + 13);
      } else {
        doc.text('RIDER GROSS TOTAL', 44 + colW * 2, subY + 13);
      }

      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(`${rParcels.toLocaleString('en-IN')} pkts`, 44, subY + 30);
      doc.text(`Rs. ${rBase.toLocaleString('en-IN')}`, 44 + colW, subY + 30);
      if (rShowIncentive) {
        doc.text(`Rs. ${rIncentive.toLocaleString('en-IN')}`, 44 + colW * 2, subY + 30);
        doc.setTextColor(...accentColor);
        doc.text(`Rs. ${rGross.toLocaleString('en-IN')}`, 44 + colW * 3, subY + 30);
      } else {
        doc.setTextColor(...accentColor);
        doc.text(`Rs. ${rGross.toLocaleString('en-IN')}`, 44 + colW * 2, subY + 30);
      }

      // Status text
      doc.setFontSize(7.5);
      if (rUnpaid > 0) {
        doc.setTextColor(180, 83, 9);
        doc.text(`Pending Due: Rs. ${rUnpaid.toLocaleString('en-IN')}`, pageWidth - 44, subY + 38, { align: 'right' });
      } else {
        doc.setTextColor(16, 122, 68);
        doc.text('Status: Fully Paid', pageWidth - 44, subY + 38, { align: 'right' });
      }

      // Signature line for physical sign-off
      subY += subBoxH + 12;
      if (subY + 22 <= pageHeight - 35) {
        doc.setFontSize(7);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(148, 163, 184);
        doc.text('Rider Signature: _______________________', 44, subY + 8);
        doc.text('Hub In-Charge / Supervisor: _______________________', pageWidth - 44, subY + 8, { align: 'right' });
        currentY = subY + 18;
      } else {
        currentY = subY;
      }
    });
  }

  // Add consistent Page Numbering across all generated pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(148, 163, 184);
    const footerStr = `Page ${p} of ${totalPages} • Courier Rider Operations Hub`;
    doc.text(footerStr, pageWidth / 2, pageHeight - 18, { align: 'center' });
  }

  // Save directly to Android Downloads (File Manager visible) or Web download + In-App Open option
  const cleanScope = String(riderFilterName || 'All_Riders').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeStart = String(startDate || 'start').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeEnd = String(endDate || 'end').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Courier_Payout_${cleanScope}_${safeStart}_to_${safeEnd}.pdf`;

  const dataUri = doc.output('datauristring');
  const base64Data = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;

  await exportFileNativelyOrWeb({
    filename,
    content: base64Data,
    mimeType: 'application/pdf',
    encoding: 'base64',
    title: 'Courier Payout Report',
    text: `Courier Rider Payout Report (${startDate} to ${endDate})`,
    dialogTitle: 'PDF रिपोर्ट सेव या शेयर करें',
  });
}
