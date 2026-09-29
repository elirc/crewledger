/* eslint-disable no-var, eqeqeq, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

// Journal exporter 3.2
//
//   exportFixed(o, cb)   the file finance imports
//   exportCsv(o, cb)     the same for spreadsheets
//   close(cb)            hang up
//
// o.company   id
// o.from      first day, '2014-03-01'
// o.to        last day, '2014-03-31', INCLUDED
// o.batch     only this batch (optional)
// o.onlyNew   only what has no exported_at (optional)
//
// See README.md. New code goes through JournalExportService.

var pg: any = require('pg');

var client: any = null;

var W = 122; // width of a line, finance checks this
var NL = '\r\n';

// ---------------------------------------------------------------- helpers

// text, left
function l(s: any, n: any): any {
  s = s == null ? '' : String(s);
  s = s.replace(/[\r\n\t]+/g, ' ');
  while (s.length < n) s = s + ' ';
  return s.substr(0, n);
}

// number, right, zeros
function z(v: any, n: any): any {
  v = String(v);
  while (v.length < n) v = '0' + v;
  return v;
}

// 2014-03-31 -> 20140331
function d(s: any): any {
  return s.substr(0, 4) + s.substr(5, 2) + s.substr(8, 2);
}

// csv field
function q(s: any): any {
  s = s == null ? '' : String(s);
  s = s.replace(/[\r\n\t]+/g, ' ');
  if (s.indexOf(',') != -1 || s.indexOf('"') != -1) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// cents -> 12.34
function m(v: any): any {
  return (v / 100).toFixed(2);
}

function getClient(cb: any): any {
  if (client) return cb(null, client);

  var c: any = new pg.Client(process.env.DATABASE_URL);
  client = c;

  c.on('error', function () {
    // db went away, connect again next time
    if (client == c) client = null;
  });

  c.connect(function (err: any) {
    if (err) {
      if (client == c) client = null;
      return cb(err);
    }
    cb(null, c);
  });
}

export function close(cb: any): any {
  if (!client) return cb(null);
  var c: any = client;
  client = null;
  c.end(function () {
    cb(null);
  });
}

// ---------------------------------------------------------------- fixed width

export function exportFixed(o: any, cb: any): any {
  // the year is in the second header, so one year per file
  if (o.from.substr(0, 4) != o.to.substr(0, 4)) {
    return { ok: false, reason: 'CROSSES_YEAR' };
  }

  var sql = "SELECT to_char(e.entry_date, 'YYYYMMDD') AS day, ";
  sql = sql + 'e.account_code, a.name AS account_name, e.description, ';
  sql = sql + 'e.debit_minor, e.credit_minor, e.batch_ref ';
  sql = sql + 'FROM gl_journal_entries e ';
  sql = sql + 'JOIN gl_accounts a ON a.company_id = e.company_id AND a.code = e.account_code ';
  sql = sql + "WHERE e.company_id = '" + o.company + "' ";
  sql = sql + "AND e.entry_date >= '" + o.from + "' ";
  sql = sql + "AND e.entry_date <= '" + o.to + "' ";
  if (o.batch) {
    sql = sql + "AND e.batch_ref = '" + o.batch + "' ";
  }
  if (o.onlyNew) {
    sql = sql + 'AND e.exported_at IS NULL ';
  }
  sql = sql + 'ORDER BY e.entry_date, e.account_code, e.id';

  getClient(function (err: any, c: any) {
    if (err) return cb(err);

    c.query(sql, function (err2: any, res: any) {
      if (err2) return cb(err2);

      var out: any = [];
      var n: any = 0;
      var dr: any = 0;
      var cr: any = 0;
      var i: any;
      var r: any;
      var t: any;
      var s: any;

      // headers
      out.push(l('01' + 'GLEXPORT' + '0302' + o.company, W));
      out.push(l('02' + d(o.from) + d(o.to) + o.from.substr(0, 4), W));
      out.push(l('03' + z(1, 8) + l('ACK', 10), W)); // do not remove!!

      // lines
      for (i = 0; i < res.rows.length; i++) {
        r = res.rows[i];
        n = n + 1;
        dr = dr + parseInt(r.debit_minor, 10);
        cr = cr + parseInt(r.credit_minor, 10);

        t = '20';
        if (r.account_code == '2999') {
          t = '21';
        }

        s = t;
        s = s + z(n, 6);
        s = s + r.day;
        s = s + l(r.account_code, 10);
        s = s + l(r.account_name, 20);
        s = s + l(r.description, 30);
        s = s + z(r.debit_minor, 15);
        s = s + z(r.credit_minor, 15);
        s = s + l(r.batch_ref, 16);
        out.push(s);
      }

      if (dr != cr) {
        return cb(new Error('UNBALANCED'));
      }

      // totals
      out.push(l('99' + z(n, 6) + z(dr, 15) + z(cr, 15), W));

      // JK 12/03/2014 - do not stamp from here any more, March was run twice and the
      // second file came out empty. whoever sends the file stamps it
      //
      // if (n > 0) {
      //   sql = 'UPDATE gl_journal_entries SET exported_at = now() ';
      //   sql = sql + "WHERE company_id = '" + o.company + "' ";
      //   sql = sql + "AND entry_date >= '" + o.from + "' ";
      //   sql = sql + "AND entry_date <= '" + o.to + "' ";
      //   c.query(sql, function (err3: any) {
      //     if (err3) return cb(err3);
      //     cb(null, { name: 'GL' + d(o.to) + '.txt', text: out.join(NL) + NL });
      //   });
      //   return;
      // }

      cb(null, {
        name: 'GL' + d(o.to) + '.txt',
        text: out.join(NL) + NL,
        count: n,
        debit: dr,
        credit: cr,
      });
    });
  });
}

// ---------------------------------------------------------------- csv

export function exportCsv(o: any, cb: any): any {
  var sql = "SELECT to_char(e.entry_date, 'YYYY-MM-DD') AS day, ";
  sql = sql + 'e.account_code, a.name AS account_name, e.description, ';
  sql = sql + 'e.debit_minor, e.credit_minor, e.batch_ref ';
  sql = sql + 'FROM gl_journal_entries e ';
  sql = sql + 'JOIN gl_accounts a ON a.company_id = e.company_id AND a.code = e.account_code ';
  sql = sql + "WHERE e.company_id = '" + o.company + "' ";
  sql = sql + "AND e.entry_date >= '" + o.from + "' ";
  sql = sql + "AND e.entry_date <= '" + o.to + "' ";
  if (o.batch) {
    sql = sql + "AND e.batch_ref = '" + o.batch + "' ";
  }
  if (o.onlyNew) {
    sql = sql + 'AND e.exported_at IS NULL ';
  }
  sql = sql + 'ORDER BY e.entry_date, e.account_code, e.id';

  getClient(function (err: any, c: any) {
    if (err) return cb(err);

    c.query(sql, function (err2: any, res: any) {
      if (err2) return cb(err2);

      var out: any = [];
      var n: any = 0;
      var dr: any = 0;
      var cr: any = 0;
      var i: any;
      var r: any;
      var t: any;
      var s: any;

      // header
      out.push('type,line,date,account,account_name,description,debit,credit,batch');

      // lines
      for (i = 0; i < res.rows.length; i++) {
        r = res.rows[i];
        n = n + 1;
        dr = dr + parseInt(r.debit_minor, 10);
        cr = cr + parseInt(r.credit_minor, 10);

        t = '20';
        if (r.account_code == '2999') {
          t = '21';
        }

        s = t;
        s = s + ',' + n;
        s = s + ',' + r.day;
        s = s + ',' + q(r.account_code);
        s = s + ',' + q(r.account_name);
        s = s + ',' + q(r.description);
        s = s + ',' + m(r.debit_minor);
        s = s + ',' + m(r.credit_minor);
        s = s + ',' + q(r.batch_ref);
        out.push(s);
      }

      if (dr != cr) {
        return cb(new Error('UNBALANCED'));
      }

      // totals
      out.push('99,' + n + ',,,,,' + m(dr) + ',' + m(cr) + ',');

      cb(null, {
        name: 'GL' + d(o.to) + '.csv',
        text: out.join(NL) + NL,
        count: n,
        debit: dr,
        credit: cr,
      });
    });
  });
}
