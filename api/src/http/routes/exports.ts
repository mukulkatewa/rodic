import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { DateTime } from 'luxon';
import type { Pool } from '../../db/pool.js';
import { CATEGORY_LABELS, DomainError } from '../../domain/types.js';
import { ZONE } from '../../sla/calendar.js';
import { OFFICER_SCOPE, loadVisible } from '../views.js';

const fmt = (d: Date | null | undefined) => (d ? DateTime.fromJSDate(d, { zone: ZONE }).toFormat('dd LLL yyyy, HH:mm') : '');
const fmtDay = (d: Date | null | undefined) => (d ? DateTime.fromJSDate(d, { zone: ZONE }).toFormat('ccc dd LLL yyyy') : '');

export function exportRoutes(pool: Pool): Router {
  const r = Router();

  /** The grievance register. Same scope as the list; internal notes are never part of any export. */
  r.get('/exports/grievances.xlsx', async (req, res) => {
    const u = req.user!;
    const params: unknown[] = [];
    let where = '';
    if (u.role === 'CONTRACTOR') { params.push(u.company_id); where = 'WHERE g.company_id = $1'; }
    else if (u.role === 'OFFICER') { params.push(u.id); where = 'WHERE ' + OFFICER_SCOPE.replaceAll('$OFFICER', '$1'); }
    const rows = (await pool.query(
      `SELECT g.*, p.code AS package_code, c.name AS company, o.name AS officer
         FROM grievances g JOIN packages p ON p.id = g.package_id JOIN companies c ON c.id = g.company_id
         LEFT JOIN users o ON o.id = g.assigned_officer_id ${where} ORDER BY g.id`,
      params,
    )).rows;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Grievance Redressal Portal';
    const ws = wb.addWorksheet('Grievance register');
    ws.columns = [
      { header: 'Number', key: 'number', width: 16 }, { header: 'Submitted (IST)', key: 'submitted', width: 20 },
      { header: 'Contractor', key: 'company', width: 26 }, { header: 'Package', key: 'pkg', width: 10 },
      { header: 'Category', key: 'category', width: 24 }, { header: 'Subject', key: 'subject', width: 40 },
      { header: 'Amount (₹)', key: 'amount', width: 14 }, { header: 'Reference', key: 'reference', width: 14 },
      { header: 'Status', key: 'status', width: 20 }, { header: 'Level', key: 'level', width: 7 },
      { header: 'Officer', key: 'officer', width: 20 }, { header: 'Original deadline', key: 'orig', width: 20 },
      { header: 'Current deadline', key: 'cur', width: 20 }, { header: 'Paused (working days)', key: 'paused', width: 12 },
      { header: 'Breached', key: 'breached', width: 9 }, { header: 'Resolved (IST)', key: 'resolved', width: 20 },
      { header: 'Closed (IST)', key: 'closed', width: 20 }, { header: 'Rating', key: 'rating', width: 8 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const g of rows) {
      ws.addRow({
        number: g.number, submitted: fmt(g.submitted_at), company: g.company, pkg: g.package_code,
        category: CATEGORY_LABELS[g.category as keyof typeof CATEGORY_LABELS], subject: g.subject, amount: g.amount ?? '',
        reference: g.reference ?? '', status: g.status.replaceAll('_', ' '), level: g.current_level, officer: g.officer ?? '',
        orig: fmt(g.original_due_at), cur: fmt(g.current_due_at), paused: g.sla_mode === 'DAYS' ? g.paused_units : `${g.paused_units} min`,
        breached: g.breached ? 'Yes' : '', resolved: fmt(g.resolved_at), closed: fmt(g.closed_at), rating: g.rating ?? '',
      });
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="grievance-register.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  });

  /** Acknowledgement letter with the grievance number (available once acknowledged). */
  r.get('/grievances/:id/acknowledgement.pdf', async (req, res) => {
    const g = await loadVisible(pool, Number(req.params.id), req.user!);
    if (!g.acknowledged_at) throw new DomainError(409, 'NOT_ACKNOWLEDGED', 'The letter is available once the grievance has been acknowledged');
    const info = (await pool.query(
      `SELECT p.code, p.name AS pname, c.name AS company, u.name AS raised_by, o.name AS officer, o.designation
         FROM grievances g JOIN packages p ON p.id = g.package_id JOIN companies c ON c.id = g.company_id
         JOIN users u ON u.id = g.raised_by LEFT JOIN users o ON o.id = g.assigned_officer_id WHERE g.id = $1`,
      [g.id],
    )).rows[0];

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${g.number}-acknowledgement.pdf"`);
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    doc.pipe(res);
    doc.fontSize(9).fillColor('#64748b').text('GRIEVANCE REDRESSAL CELL', { align: 'right' });
    doc.moveDown(1.5);
    doc.fillColor('#0f172a').fontSize(18).text('Acknowledgement of Grievance');
    doc.moveDown(0.3).fontSize(11).fillColor('#4f46e5').text(`Grievance No. ${g.number}`);
    doc.moveDown(1).fillColor('#0f172a').fontSize(10.5);
    doc.text(`Date: ${fmtDay(g.acknowledged_at)}`);
    doc.moveDown(0.8).text(`To,\n${info.raised_by}\n${info.company}`);
    doc.moveDown(1).font('Helvetica-Bold').text(`Subject: ${g.subject}`).font('Helvetica');
    doc.moveDown(0.8).text(
      `This is to acknowledge receipt of your grievance under the category "${CATEGORY_LABELS[g.category]}" for package ${info.code} (${info.pname}), ` +
      `submitted on ${fmt(g.submitted_at)} IST${g.reference ? `, reference ${g.reference}` : ''}.`,
      { align: 'justify' },
    );
    doc.moveDown(0.8).text(
      `It is being examined by ${info.officer ?? 'the assigned officer'}${info.designation ? `, ${info.designation}` : ''} (Level ${g.current_level}). ` +
      `A reply is due by ${fmtDay(g.current_due_at)}. Working days exclude Sundays, the 2nd and 4th Saturdays and notified holidays. ` +
      `If it is not resolved in time, it will be escalated automatically to the next level.`,
      { align: 'justify' },
    );
    doc.moveDown(0.8).text('Please quote the grievance number in all further correspondence.');
    doc.moveDown(3).text('Grievance Redressal Cell');
    doc.fontSize(8).fillColor('#94a3b8').text('This is a system-generated letter and does not require a signature.', 56, 770);
    doc.end();
  });

  return r;
}
