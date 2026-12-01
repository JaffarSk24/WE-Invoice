// An entry with several transaction details is split only when the details
// carry their own amounts adding up to the entry. Tatra banka books its
// monthly package fee as one entry with an empty detail and a breakdown;
// it is one movement, and the line an older version made of the breakdown
// is reported as superseded.
import { describe, it, expect } from 'vitest';
import { parseCamt053 } from './camt053.js';

const NS = 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.02';
const statement = (entries) => `<?xml version="1.0" encoding="utf-8"?><Document xmlns="${NS}"><BkToCstmrStmt><Stmt><Id>S1</Id>
<Acct><Id><IBAN>SK3112000000198742637541</IBAN></Id><Ccy>EUR</Ccy></Acct>${entries}</Stmt></BkToCstmrStmt></Document>`;

const feeEntry = `<Ntry><NtryRef>2024981855317</NtryRef><Amt Ccy="EUR">7.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>2026-10-31</Dt></BookgDt><ValDt><Dt>2026-10-31</Dt></ValDt>
<NtryDtls><TxDtls><Refs><AcctSvcrRef>VP26103101878797</AcctSvcrRef></Refs></TxDtls></NtryDtls>
<NtryDtls><Btch><TtlAmt Ccy="EUR">7.00</TtlAmt><CdtDbtInd>CRDT</CdtDbtInd></Btch><TxDtls><Refs><AcctSvcrRef>548885483</AcctSvcrRef></Refs>
<AmtDtls><InstdAmt><Amt Ccy="EUR">7.00</Amt></InstdAmt></AmtDtls>
<AddtlTxInf>&lt;TxInf2 TxTpCd="B3"&gt;&lt;Nrtv&gt;Tatra Business&lt;/Nrtv&gt;&lt;/TxInf2&gt;</AddtlTxInf></TxDtls></NtryDtls>
<AddtlNtryInf>&lt;NtryInf Ctg="CA_101" FeeTp="BUNDL"&gt;&lt;Nrtv&gt;Poplatok za balík&lt;/Nrtv&gt;&lt;/NtryInf&gt;</AddtlNtryInf></Ntry>`;

const detail = (ref, amount, name) => `<TxDtls><Refs><AcctSvcrRef>${ref}</AcctSvcrRef></Refs><AmtDtls><TxAmt><Amt Ccy="EUR">${amount}</Amt></TxAmt></AmtDtls>
<RltdPties><Dbtr><Nm>${name}</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Faktura ${ref}</Ustrd></RmtInf></TxDtls>`;
const batch = (total, details) => `<Ntry><NtryRef>B1</NtryRef><Amt Ccy="EUR">${total}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>2026-11-02</Dt></BookgDt><NtryDtls>${details}</NtryDtls></Ntry>`;

describe('CAMT.053 entries with several details', () => {
  it('reads the package fee once, and names the line an older version made of its breakdown', () => {
    const result = parseCamt053(statement(feeEntry));
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0]).toMatchObject({ date: '2026-10-31', amount: '-7.00', message: 'Poplatok za balík', ref: 'VP26103101878797' });
    expect(result.superseded).toEqual([{ date: '2026-10-31', amount: '-7.00', ref: '548885483' }]);
  });

  it('splits a batch whose details add up to the entry', () => {
    const result = parseCamt053(statement(batch('30.00', detail('A1', '10.00', 'Alfa') + detail('A2', '20.00', 'Beta'))));
    expect(result.transactions.map(t => [t.amount, t.counterpartyName, t.ref])).toEqual([['10.00', 'Alfa', 'A1'], ['20.00', 'Beta', 'A2']]);
    expect(result.superseded).toEqual([]);
  });

  it('keeps one movement when the details do not add up, with the party of the detail that has one', () => {
    const result = parseCamt053(statement(batch('30.00', '<TxDtls><Refs><AcctSvcrRef>X0</AcctSvcrRef></Refs></TxDtls>' + detail('X1', '10.00', 'Gama'))));
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0]).toMatchObject({ amount: '30.00', counterpartyName: 'Gama', ref: 'X0' });
  });
});
