/**
 * Pure-logic tests for the print dispatcher. Heavy imports (electron,
 * prisma, the actual TCP/CUPS senders) are mocked so the suite runs in
 * < 200ms with no hardware and no DB.
 *
 * Run with:  pnpm test
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---- Mocks --------------------------------------------------------------
// `prisma` is imported by the dispatcher both inside `buildOrderBuckets`
// (SKU → category lookup) AND by the PR 3 retry queue helpers
// (PrintJob create/findMany/findFirst). Default to no menu rows + a
// stub that records every PrintJob.create so tests can inspect what
// would have been persisted.
//
// Vitest hoists `vi.mock` factories — refs must come from `vi.hoisted`.
const {
  defaultSendNetwork,
  findMenuItems,
  findCategories,
  printJobCreate,
  printJobFindMany,
  printJobFindFirst,
  sendNetwork,
  sendCups,
  sendHtml,
  buildEscpos,
  buildHtml,
  sendSerial,
  notice,
} = vi.hoisted(() => {
  async function defaultSendNetwork(
    _ip: string,
    _port: number,
    _buf: Buffer,
    _opts?: { forceProtocol?: string },
  ) {
    return { ok: true as boolean };
  }
  const findMenuItems = vi.fn(async () => [] as any[]);
  const findCategories = vi.fn(async () => [] as any[]);
  const printJobCreate = vi.fn(async (_args: unknown) => ({ id: 1 }) as any);
  const printJobFindMany = vi.fn(async () => [] as any[]);
  const printJobFindFirst = vi.fn(async () => null as any);
  const sendNetwork = vi.fn(defaultSendNetwork);
  const sendCups = vi.fn(async () => ({ ok: true }));
  const sendHtml = vi.fn(async () => ({ ok: true }));
  const buildEscpos = vi.fn(() => Buffer.from('ESCPOS'));
  const buildHtml = vi.fn(() => '<html/>');
  const sendSerial = vi.fn(async () => ({ ok: true }));
  // Who gets told about a slip that did not print, and what.
  const notice = {
    queued: vi.fn(async (_args: any) => undefined),
    failed: vi.fn(async (_args: any) => undefined),
    noPrinter: vi.fn(() => undefined),
  };
  return {
    defaultSendNetwork,
    findMenuItems,
    findCategories,
    printJobCreate,
    printJobFindMany,
    printJobFindFirst,
    sendNetwork,
    sendCups,
    sendHtml,
    buildEscpos,
    buildHtml,
    sendSerial,
    notice,
  };
});

vi.mock('./printJobNotify', () => ({
  notifyStationPrintQueued: notice.queued,
  notifyStationPrintFailed: notice.failed,
  notifyNoPrinter: notice.noPrinter,
}));

vi.mock('@db/client', () => ({
  prisma: {
    menuItem: { findMany: findMenuItems },
    category: { findMany: findCategories },
    printJob: {
      create: printJobCreate,
      findMany: printJobFindMany,
      findFirst: printJobFindFirst,
    },
  },
}));

vi.mock('../print', () => ({
  buildEscposTicket: buildEscpos,
  buildHtmlReceipt: buildHtml,
  printHtmlToSystemPrinter: sendHtml,
  sendToCupsRawPrinter: sendCups,
  sendToPrinterVerbose: sendNetwork,
}));

vi.mock('../serial', () => ({
  sendToSerialPrinter: sendSerial,
}));

import {
  buildTestPrintBuffer,
  dispatchTicket,
  enqueuePrintRetry,
  isTransientPrintError,
  normalizePrinterProfiles,
  pickActiveReceiptProfile,
  pickPrinterProfile,
  printWithProfile,
  paymentPrintWaitsForPrinters,
  printerRecentlyDown,
  nextPendingRetryAt,
  PRINTER_DOWN_HOLD_MS,
  resetPrinterDownForTests,
  fireDispatchTicket,
  profileMode,
  RETRY_MAX_ATTEMPTS,
  setRetryWakeup,
  testPrintWithProfile,
} from './printDispatcher';

beforeEach(() => {
  resetPrinterDownForTests();
  findMenuItems.mockReset().mockResolvedValue([]);
  findCategories.mockReset().mockResolvedValue([]);
  printJobCreate.mockReset().mockImplementation(
    async (_args: unknown) =>
      ({
        id: 1,
      }) as any,
  );
  printJobFindMany.mockReset().mockResolvedValue([] as any);
  printJobFindFirst.mockReset().mockResolvedValue(null as any);
  sendNetwork.mockReset().mockImplementation(defaultSendNetwork);
  sendCups.mockReset().mockResolvedValue({ ok: true });
  sendHtml.mockReset().mockResolvedValue({ ok: true });
  sendSerial.mockReset().mockResolvedValue({ ok: true });
  buildEscpos.mockClear();
  buildHtml.mockClear();
  for (const f of Object.values(notice)) f.mockClear();
});

// ---- profileMode --------------------------------------------------------

describe('profileMode', () => {
  it('honours an explicit mode', () => {
    expect(profileMode({ mode: 'NETWORK' })).toBe('NETWORK');
    expect(profileMode({ mode: 'SYSTEM' })).toBe('SYSTEM');
    expect(profileMode({ mode: 'SERIAL' })).toBe('SERIAL');
  });
  it('infers SERIAL from serialPath when mode is missing', () => {
    expect(profileMode({ serialPath: '/dev/ttyUSB0' })).toBe('SERIAL');
  });
  it('infers SYSTEM from deviceName when mode is missing', () => {
    expect(profileMode({ deviceName: 'EPSON_TM_T20' })).toBe('SYSTEM');
  });
  it('falls back to NETWORK', () => {
    expect(profileMode({})).toBe('NETWORK');
    expect(profileMode(null)).toBe('NETWORK');
  });
});

// ---- profile selection --------------------------------------------------

describe('normalizePrinterProfiles', () => {
  it('returns the new printers[] array when present', () => {
    const out = normalizePrinterProfiles({
      printers: [
        { id: 'a', name: 'A', enabled: true },
        { id: 'b', name: 'B', enabled: true },
      ],
    });
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
  });
  it('filters out disabled profiles', () => {
    const out = normalizePrinterProfiles({
      printers: [
        { id: 'a', name: 'A', enabled: true },
        { id: 'b', name: 'B', enabled: false },
      ],
    });
    expect(out.map((p) => p.id)).toEqual(['a']);
  });
  it('falls back to legacy singular printer', () => {
    const out = normalizePrinterProfiles({
      printer: { ip: '10.0.0.5', port: 9100 },
    });
    expect(out).toEqual([
      {
        id: 'default',
        name: 'Default printer',
        enabled: true,
        ip: '10.0.0.5',
        port: 9100,
      },
    ]);
  });
  it('returns [] when nothing is configured', () => {
    expect(normalizePrinterProfiles({})).toEqual([]);
    expect(normalizePrinterProfiles({ printer: {} })).toEqual([]);
  });
});

describe('pickPrinterProfile', () => {
  const settings = {
    printers: [
      { id: 'kitchen', name: 'Kitchen', enabled: true },
      { id: 'bar', name: 'Bar', enabled: true },
    ],
  };
  it('returns the matching id', () => {
    expect(pickPrinterProfile(settings, 'bar')?.id).toBe('bar');
  });
  it('falls back to first enabled when id is unknown', () => {
    expect(pickPrinterProfile(settings, 'nope')?.id).toBe('kitchen');
  });
  it('returns null when no profiles', () => {
    expect(pickPrinterProfile({}, 'bar')).toBeNull();
  });
});

describe('pickActiveReceiptProfile', () => {
  it('uses printerRouting.receiptPrinterId when set', () => {
    expect(
      pickActiveReceiptProfile({
        printers: [
          { id: 'a', enabled: true },
          { id: 'b', enabled: true },
        ],
        printerRouting: { receiptPrinterId: 'b' },
      })?.id,
    ).toBe('b');
  });
  it('falls back to a profile literally named "default"', () => {
    expect(
      pickActiveReceiptProfile({
        printers: [
          { id: 'a', enabled: true },
          { id: 'default', enabled: true },
        ],
      })?.id,
    ).toBe('default');
  });
  it('falls back to the first enabled profile', () => {
    expect(
      pickActiveReceiptProfile({
        printers: [{ id: 'a', enabled: true }],
      })?.id,
    ).toBe('a');
  });
  it('returns null with nothing configured', () => {
    expect(pickActiveReceiptProfile({})).toBeNull();
  });
});

// ---- buildTestPrintBuffer ----------------------------------------------

describe('buildTestPrintBuffer', () => {
  it('emits an ESC/POS init + cut envelope', () => {
    const buf = buildTestPrintBuffer({ printerName: 'KitchenA' });
    const s = buf.toString('binary');
    // ESC @  initialise
    expect(s.startsWith('\x1b@')).toBe(true);
    // Includes the printer name in the body
    expect(s).toContain('KitchenA');
    // GS V A 0x10  partial cut (ends the slip)
    expect(s.includes('\x1dV\x41\x10')).toBe(true);
  });
});

// ---- printWithProfile (mode dispatch) -----------------------------------

describe('printWithProfile', () => {
  const payload = {
    area: 'A',
    tableLabel: 'T1',
    items: [{ name: 'Test', qty: 1, unitPrice: 1 }],
  } as any;

  it('NETWORK with port 9100 picks RAW and forwards to sendToPrinterVerbose', async () => {
    await printWithProfile(
      payload,
      {} as any,
      {
        id: 'p',
        name: 'P',
        mode: 'NETWORK',
        ip: '10.0.0.1',
        port: 9100,
      } as any,
    );
    expect(sendNetwork).toHaveBeenCalledTimes(1);
    expect(sendNetwork).toHaveBeenCalledWith(
      '10.0.0.1',
      9100,
      expect.any(Buffer),
      { forceProtocol: 'RAW' },
    );
  });

  it('NETWORK with port 515 forces LPR', async () => {
    await printWithProfile(
      payload,
      {} as any,
      { id: 'p', name: 'P', mode: 'NETWORK', ip: '10.0.0.1', port: 515 } as any,
    );
    expect(sendNetwork).toHaveBeenCalledWith(
      '10.0.0.1',
      515,
      expect.any(Buffer),
      { forceProtocol: 'LPR' },
    );
  });

  it('SYSTEM raw routes through sendToCupsRawPrinter', async () => {
    await printWithProfile(
      payload,
      {} as any,
      {
        id: 'p',
        name: 'P',
        mode: 'SYSTEM',
        deviceName: 'EPSON',
        systemRawEscpos: true,
      } as any,
    );
    expect(sendCups).toHaveBeenCalledWith({
      deviceName: 'EPSON',
      data: expect.any(Buffer),
    });
    expect(sendHtml).not.toHaveBeenCalled();
  });

  it('SYSTEM non-raw routes through printHtmlToSystemPrinter', async () => {
    await printWithProfile(
      payload,
      {} as any,
      {
        id: 'p',
        name: 'P',
        mode: 'SYSTEM',
        deviceName: 'EPSON',
        systemRawEscpos: false,
      } as any,
    );
    expect(sendHtml).toHaveBeenCalledTimes(1);
    expect(sendCups).not.toHaveBeenCalled();
  });

  it('SERIAL routes through sendToSerialPrinter', async () => {
    await printWithProfile(
      payload,
      {} as any,
      {
        id: 'p',
        name: 'P',
        mode: 'SERIAL',
        serialPath: '/dev/ttyUSB0',
        baudRate: 19200,
      } as any,
    );
    expect(sendSerial).toHaveBeenCalledTimes(1);
  });

  it('returns a failed print instead of throwing', async () => {
    sendSerial.mockRejectedValueOnce(new Error('serialport module missing'));
    const r = await printWithProfile(
      payload,
      {} as any,
      { id: 'p', name: 'P', mode: 'SERIAL', serialPath: '/dev/x' } as any,
    );
    expect(r).toEqual({ ok: false, error: 'serialport module missing' });
  });

  it('NETWORK with no IP fails fast', async () => {
    const r = await printWithProfile(
      payload,
      {} as any,
      { id: 'p', name: 'P', mode: 'NETWORK' } as any,
    );
    expect(r.ok).toBe(false);
    expect(sendNetwork).not.toHaveBeenCalled();
  });

  it('retries transient ECONNREFUSED when retries=1', async () => {
    sendNetwork
      .mockImplementationOnce(async (..._args: unknown[]) => ({
        ok: false,
        error: 'fail',
        code: 'ECONNREFUSED',
      }))
      .mockImplementationOnce(async (..._args: unknown[]) => ({ ok: true }));
    const r = await printWithProfile(
      payload,
      {} as any,
      {
        id: 'p',
        name: 'P',
        mode: 'NETWORK',
        ip: '10.0.0.1',
        port: 9100,
      } as any,
      { retries: 1 },
    );
    expect(r.ok).toBe(true);
    expect(sendNetwork).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry non-transient errors (e.g. paper out)', async () => {
    sendNetwork.mockImplementation(async (..._args: unknown[]) => ({
      ok: false,
      error: 'paper out',
    }));
    await printWithProfile(
      payload,
      {} as any,
      {
        id: 'p',
        name: 'P',
        mode: 'NETWORK',
        ip: '10.0.0.1',
        port: 9100,
      } as any,
      { retries: 3 },
    );
    expect(sendNetwork).toHaveBeenCalledTimes(1);
  });
});

// ---- dispatchTicket (high-level routing) --------------------------------

describe('dispatchTicket', () => {
  it('returns ok=false when no printer is configured', async () => {
    const r = await dispatchTicket({} as any, {} as any);
    expect(r.ok).toBe(false);
    expect(r.firstError).toMatch(/no printer/i);
  });

  it('routes a non-ORDER ticket to the receipt profile only', async () => {
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [{ name: 'x', qty: 1, unitPrice: 1 }],
        meta: { kind: 'PAYMENT' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: { enabled: true, receiptPrinterId: 'receipt' },
      } as any,
      { retries: 0 },
    );
    expect(r.ok).toBe(true);
    expect(r.perPrinter).toEqual([
      { profileId: 'receipt', ok: true, error: undefined },
    ]);
    expect(sendNetwork).toHaveBeenCalledTimes(1);
    expect(sendNetwork).toHaveBeenCalledWith(
      '10.0.0.1',
      9100,
      expect.any(Buffer),
      {
        forceProtocol: 'RAW',
      },
    );
  });

  it('default retries=1: one silent retry on transient TCP errors', async () => {
    sendNetwork
      .mockResolvedValueOnce({
        ok: false,
        error: 'blip',
        code: 'ECONNREFUSED',
      } as any)
      .mockResolvedValueOnce({ ok: true });
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [{ name: 'x', qty: 1, unitPrice: 1 }],
        meta: { kind: 'PAYMENT' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
      } as any,
      // No `retries` opt → falls through to default of 1.
    );
    expect(r.ok).toBe(true);
    expect(sendNetwork).toHaveBeenCalledTimes(2);
  });

  it('routing OFF: an ORDER also lands on a single (receipt) printer', async () => {
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'pizza', qty: 1, unitPrice: 1, categoryName: 'food' },
          { name: 'beer', qty: 1, unitPrice: 1, categoryName: 'drinks' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: { enabled: false },
      } as any,
      { retries: 0 },
    );
    expect(r.ok).toBe(true);
    expect(r.perPrinter.length).toBe(1);
  });

  it('orders an unrouted ORDER by the admin category order before printing', async () => {
    findCategories.mockResolvedValue([
      { id: 1, sortOrder: 0 },
      { id: 2, sortOrder: 1 },
      { id: 3, sortOrder: 2 },
      { id: 4, sortOrder: 3 },
    ]);

    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'Parfe', qty: 1, unitPrice: 1, categoryId: 3 },
          { name: 'Antipasta', qty: 1, unitPrice: 1, categoryId: 1 },
          { name: 'Pice ulishtja', qty: 1, unitPrice: 1, categoryId: 4 },
          { name: 'Salmon', qty: 1, unitPrice: 1, categoryId: 2 },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: { enabled: false },
      } as any,
      { retries: 0 },
    );

    expect(buildEscpos).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ name: 'Antipasta' }),
          expect.objectContaining({ name: 'Salmon' }),
          expect.objectContaining({ name: 'Parfe' }),
          expect.objectContaining({ name: 'Pice ulishtja' }),
        ],
      }),
      expect.anything(),
    );
  });

  it('orders customer TICKET prints by admin category order', async () => {
    findCategories.mockResolvedValue([
      { id: 1, sortOrder: 0 },
      { id: 2, sortOrder: 1 },
      { id: 3, sortOrder: 2 },
    ]);

    await dispatchTicket(
      {
        area: 'Salla',
        tableLabel: '1',
        items: [
          { name: 'Linguini fruta deti', qty: 1, unitPrice: 1, categoryId: 2 },
          { name: 'Antipastë e shtëpisë', qty: 1, unitPrice: 1, categoryId: 1 },
          { name: 'Sufle me Parfe', qty: 1, unitPrice: 1, categoryId: 3 },
        ],
        meta: { kind: 'TICKET' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: { enabled: false },
      } as any,
      { retries: 0 },
    );

    expect(buildEscpos).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ name: 'Antipastë e shtëpisë' }),
          expect.objectContaining({ name: 'Linguini fruta deti' }),
          expect.objectContaining({ name: 'Sufle me Parfe' }),
        ],
      }),
      expect.anything(),
    );
  });

  it('enriches SKU-only ORDER lines before sorting by category', async () => {
    findCategories.mockResolvedValue([
      { id: 1, sortOrder: 0 },
      { id: 2, sortOrder: 1 },
    ]);
    findMenuItems.mockResolvedValue([
      { sku: 'burrata', categoryId: 1 },
      { sku: 'steak', categoryId: 2 },
    ]);

    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'Biftek', qty: 1, unitPrice: 1, sku: 'steak' },
          { name: 'Burrata', qty: 1, unitPrice: 1, sku: 'burrata' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: { enabled: false },
      } as any,
      { retries: 0 },
    );

    expect(buildEscpos).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ name: 'Burrata', categoryId: 1 }),
          expect.objectContaining({ name: 'Biftek', categoryId: 2 }),
        ],
      }),
      expect.anything(),
    );
  });

  it('routing ON + ORDER: legacy category map still merges categories on the same printer', async () => {
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'coffee', qty: 1, unitPrice: 1, categoryName: 'hot drinks' },
          { name: 'beer', qty: 1, unitPrice: 1, categoryName: 'beer' },
          { name: 'pizza', qty: 1, unitPrice: 1, categoryName: 'food' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'bar',
            name: 'Bar',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.3',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          receiptPrinterId: 'receipt',
          categories: {
            'hot drinks': 'bar',
            beer: 'bar',
            food: 'kitchen',
          },
        },
      } as any,
      { retries: 0 },
    );
    expect(r.ok).toBe(true);
    expect(sendNetwork).toHaveBeenCalledTimes(2);
    type EscposCall = [{ items?: Array<{ name: string }> }];
    const barPayload = (buildEscpos.mock.calls as unknown as EscposCall[])
      .map(([payload]) => payload)
      .find((payload) => payload.items?.some((it) => it.name === 'beer'));
    expect(barPayload?.items).toHaveLength(2);
    expect(barPayload!.items!.map((it) => it.name).sort()).toEqual([
      'beer',
      'coffee',
    ]);
  });

  it('routing ON + ORDER: two routings on the same printer print two slips', async () => {
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'burger', qty: 1, unitPrice: 1, categoryName: 'steaks' },
          { name: 'salad', qty: 1, unitPrice: 1, categoryName: 'salads' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          receiptPrinterId: 'receipt',
          routes: [
            {
              id: 'grill',
              name: 'Grill',
              printerId: 'kitchen',
              categoryIds: ['steaks'],
            },
            {
              id: 'cold',
              name: 'Cold Starters',
              printerId: 'kitchen',
              categoryIds: ['salads'],
            },
          ],
        },
      } as any,
      { retries: 0 },
    );
    expect(r.ok).toBe(true);
    expect(sendNetwork).toHaveBeenCalledTimes(2);
    expect(sendNetwork.mock.calls.map((c) => c[0])).toEqual([
      '10.0.0.2',
      '10.0.0.2',
    ]);
    type EscposCall = [
      { items?: Array<{ name: string }>; meta?: { routeLabel?: string } },
    ];
    const payloads = (buildEscpos.mock.calls as unknown as EscposCall[]).map(
      ([payload]) => payload,
    );
    const grill = payloads.find((p) => p.meta?.routeLabel === 'Grill');
    const cold = payloads.find((p) => p.meta?.routeLabel === 'Cold Starters');
    expect(grill?.items?.map((it) => it.name)).toEqual(['burger']);
    expect(cold?.items?.map((it) => it.name)).toEqual(['salad']);
    expect(r.perPrinter.map((p) => p.profileId)).toEqual([
      'kitchen',
      'kitchen',
    ]);
  });

  it('prints two routings on the same printer one after another', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    sendNetwork.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 40));
      inFlight -= 1;
      return { ok: true };
    });
    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'burger', qty: 1, unitPrice: 1, categoryName: 'steaks' },
          { name: 'salad', qty: 1, unitPrice: 1, categoryName: 'salads' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          routes: [
            {
              id: 'grill',
              name: 'Grill',
              printerId: 'kitchen',
              categoryIds: ['steaks'],
            },
            {
              id: 'cold',
              name: 'Cold Starters',
              printerId: 'kitchen',
              categoryIds: ['salads'],
            },
          ],
        },
      } as any,
      { retries: 0 },
    );
    expect(sendNetwork).toHaveBeenCalledTimes(2);
    expect(maxInFlight).toBe(1);
  });

  it('routing ON + ORDER: splits items by category to separate printers', async () => {
    // This is the iOS routing fix — used to never trigger from the
    // HTTP path. Now both Electron and HTTP routes go through this.
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'pizza', qty: 1, unitPrice: 1, categoryName: 'food' },
          { name: 'beer', qty: 1, unitPrice: 1, categoryName: 'drinks' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'bar',
            name: 'Bar',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.3',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          receiptPrinterId: 'receipt',
          categories: { food: 'kitchen', drinks: 'bar' },
        },
      } as any,
      { retries: 0 },
    );
    expect(r.ok).toBe(true);
    // Two slips: one for the kitchen, one for the bar.
    const ips = sendNetwork.mock.calls.map((c) => c[0]).sort();
    expect(ips).toEqual(['10.0.0.2', '10.0.0.3']);
    expect(r.perPrinter.map((p) => p.profileId).sort()).toEqual([
      'bar',
      'kitchen',
    ]);
  });

  it('prints routed ORDER slips in parallel so a slow kitchen does not delay the bar', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    sendNetwork.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 40));
      inFlight -= 1;
      return { ok: true };
    });
    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'pizza', qty: 1, unitPrice: 1, categoryName: 'food' },
          { name: 'beer', qty: 1, unitPrice: 1, categoryName: 'drinks' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'bar',
            name: 'Bar',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.3',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          receiptPrinterId: 'receipt',
          categories: { food: 'kitchen', drinks: 'bar' },
        },
      } as any,
      { retries: 0 },
    );
    expect(maxInFlight).toBe(2);
  });

  it('only payments wait on the physical printer before answering the waiter', () => {
    expect(paymentPrintWaitsForPrinters('PAYMENT')).toBe(true);
    expect(paymentPrintWaitsForPrinters('ORDER')).toBe(false);
    expect(paymentPrintWaitsForPrinters('TICKET')).toBe(false);
    expect(paymentPrintWaitsForPrinters('')).toBe(false);
  });

  it('fireDispatchTicket returns before a hung printer ACKs', async () => {
    sendNetwork.mockImplementation(() => new Promise(() => {}));
    const onDone = vi.fn();
    fireDispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [{ name: 'x', qty: 1, unitPrice: 1 }],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
      } as any,
      { retries: 0 },
      onDone,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('reports per-printer failures and a first error', async () => {
    sendNetwork.mockImplementation(async (ip: string, ..._rest: unknown[]) =>
      ip === '10.0.0.2'
        ? { ok: false, error: 'kitchen offline', code: 'ECONNREFUSED' }
        : { ok: true },
    );
    const r = await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'pizza', qty: 1, unitPrice: 1, categoryName: 'food' },
          { name: 'beer', qty: 1, unitPrice: 1, categoryName: 'drinks' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'bar',
            name: 'Bar',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.3',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          receiptPrinterId: 'receipt',
          categories: { food: 'kitchen', drinks: 'bar' },
        },
      } as any,
      { retries: 0 },
    );
    expect(r.ok).toBe(false);
    expect(r.failures).toBe(1);
    expect(r.firstError).toMatch(/kitchen offline/);
  });
});

// ---- testPrintWithProfile ----------------------------------------------

describe('testPrintWithProfile', () => {
  it('NETWORK forces RAW for port 9100', async () => {
    await testPrintWithProfile(
      {
        id: 'p',
        name: 'P',
        mode: 'NETWORK',
        ip: '10.0.0.1',
        port: 9100,
      } as any,
      {} as any,
    );
    expect(sendNetwork).toHaveBeenCalledWith(
      '10.0.0.1',
      9100,
      expect.any(Buffer),
      { forceProtocol: 'RAW' },
    );
  });
  it('NETWORK forces LPR for port 515', async () => {
    await testPrintWithProfile(
      { id: 'p', name: 'P', mode: 'NETWORK', ip: '10.0.0.1', port: 515 } as any,
      {} as any,
    );
    expect(sendNetwork).toHaveBeenCalledWith(
      '10.0.0.1',
      515,
      expect.any(Buffer),
      { forceProtocol: 'LPR' },
    );
  });
  it('SERIAL with no path returns a friendly error (no transport call)', async () => {
    const r = await testPrintWithProfile(
      { id: 'p', name: 'P', mode: 'SERIAL' } as any,
      {} as any,
    );
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/serial/i);
    expect(sendSerial).not.toHaveBeenCalled();
  });
});

// ---- isTransientPrintError ---------------------------------------------

describe('isTransientPrintError', () => {
  it('matches the codes thrown by sendToPrinterVerbose', () => {
    expect(isTransientPrintError('Send failed: connect ECONNREFUSED')).toBe(
      true,
    );
    expect(isTransientPrintError('Send failed: ETIMEDOUT')).toBe(true);
    expect(isTransientPrintError('Address: 10.0.0.5:9100 — EHOSTUNREACH')).toBe(
      true,
    );
    expect(isTransientPrintError('socket hang up')).toBe(true);
    expect(isTransientPrintError('LPR connect timeout')).toBe(true);
    expect(isTransientPrintError('fetch failed')).toBe(true);
    // Regression: kernel alternates between EHOSTUNREACH (was OK) and
    // EHOSTDOWN (was wrongly dropped) when the printer is unplugged
    // mid-burst, so half the receipts vanished. Both should retry.
    expect(
      isTransientPrintError(
        'connect EHOSTDOWN 192.168.1.87:9100 - Local (192.168.1.78:49949)',
      ),
    ).toBe(true);
    expect(isTransientPrintError('Host is down')).toBe(true);
    expect(isTransientPrintError('connect ENETDOWN')).toBe(true);
  });
  it('does NOT match permanent errors', () => {
    expect(isTransientPrintError('out of paper')).toBe(false);
    expect(isTransientPrintError('Printer IP not configured')).toBe(false);
    expect(isTransientPrintError('LPR NACK')).toBe(false);
    expect(isTransientPrintError('')).toBe(false);
    expect(isTransientPrintError(null)).toBe(false);
    expect(isTransientPrintError(undefined)).toBe(false);
  });
});

// ---- enqueuePrintRetry --------------------------------------------------

describe('enqueuePrintRetry', () => {
  it('persists a RETRY row with the next backoff slot on first failure', async () => {
    const wakeup = vi.fn();
    setRetryWakeup(wakeup);
    try {
      const r = await enqueuePrintRetry({
        payload: { area: 'A', tableLabel: 'T1', items: [] } as any,
        printerProfileId: 'kitchen',
        error: 'ECONNREFUSED',
        priorAttempts: 1,
      });
      expect(r.status).toBe('RETRY');
      expect(printJobCreate).toHaveBeenCalledTimes(1);
      const passed = printJobCreate.mock.calls[0][0] as any;
      expect(passed.data.status).toBe('RETRY');
      expect(passed.data.attempts).toBe(1);
      expect(passed.data.printerProfileId).toBe('kitchen');
      expect(passed.data.lastError).toBe('ECONNREFUSED');
      expect(passed.data.nextAttemptAt).toBeInstanceOf(Date);
      // First retry slot is 5 s — give a wide window for jitter / clock skew.
      const ms = (passed.data.nextAttemptAt as Date).getTime() - Date.now();
      expect(ms).toBeGreaterThan(2_000);
      expect(ms).toBeLessThan(10_000);
      // The wake-up callback should be invoked so the loop sleeps no
      // longer than the new row's nextAttemptAt.
      expect(wakeup).toHaveBeenCalledTimes(1);
    } finally {
      setRetryWakeup(null);
    }
  });

  it('writes a FAILED row (not a RETRY) once attempts hit RETRY_MAX_ATTEMPTS', async () => {
    const r = await enqueuePrintRetry({
      payload: { area: 'A', tableLabel: 'T1', items: [] } as any,
      printerProfileId: 'kitchen',
      error: 'ECONNREFUSED',
      priorAttempts: RETRY_MAX_ATTEMPTS,
    });
    expect(r.status).toBe('FAILED');
    const passed = printJobCreate.mock.calls[0][0] as any;
    expect(passed.data.status).toBe('FAILED');
    // No nextAttemptAt for permanent failures.
    expect(passed.data.nextAttemptAt).toBeUndefined();
  });
});

// ---- dispatchTicket + persistRetryOnTransientFailure -------------------

describe('dispatchTicket retry-queue integration', () => {
  it('does NOT enqueue a retry when persist flag is omitted (default off)', async () => {
    sendNetwork.mockImplementation(async (..._args: unknown[]) => ({
      ok: false,
      error: 'ECONNREFUSED',
    }));
    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [],
        meta: { kind: 'PAYMENT' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
      } as any,
      { retries: 0 },
    );
    expect(printJobCreate).not.toHaveBeenCalled();
  });

  it('enqueues exactly one retry per failed transient destination', async () => {
    sendNetwork.mockImplementation(async (..._args: unknown[]) => ({
      ok: false,
      error: 'ECONNREFUSED',
    }));
    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [],
        meta: { kind: 'PAYMENT' },
      } as any,
      {
        printers: [
          {
            id: 'r',
            name: 'R',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
      } as any,
      { retries: 0, persistRetryOnTransientFailure: true },
    );
    expect(printJobCreate).toHaveBeenCalledTimes(1);
    expect((printJobCreate.mock.calls[0][0] as any).data.status).toBe('RETRY');
    expect((printJobCreate.mock.calls[0][0] as any).data.printerProfileId).toBe(
      'r',
    );
  });

  const oneReceiptPrinter = {
    printers: [
      {
        id: 'r',
        name: 'R',
        enabled: true,
        mode: 'NETWORK',
        ip: '10.0.0.1',
        port: 9100,
      },
    ],
  } as any;
  const slip = (kind: string) =>
    ({ area: 'A', tableLabel: 'T1', items: [], meta: { kind } }) as any;
  const keep = { retries: 0, persistRetryOnTransientFailure: true };

  it('keeps a slip waiting cannot fix under Printer jobs, and says so once', async () => {
    // It used to be dropped: not retried, not listed, nothing to reprint.
    sendNetwork.mockResolvedValue({ ok: false, error: 'out of paper' } as any);
    const r = await dispatchTicket(slip('PAYMENT'), oneReceiptPrinter, keep);
    expect(r).toMatchObject({ ok: false, willRetry: false });
    expect(printJobCreate).toHaveBeenCalledTimes(1);
    const { data } = printJobCreate.mock.calls[0][0] as any;
    expect(data).toMatchObject({
      status: 'FAILED',
      printerProfileId: 'r',
      lastError: 'out of paper',
    });
    expect(data.nextAttemptAt).toBeUndefined();
    expect(notice.failed).toHaveBeenCalledTimes(1);
    expect(notice.failed.mock.calls[0][0]).toMatchObject({
      printerId: 'r',
      printerName: 'R',
    });
    expect(notice.queued).not.toHaveBeenCalled();
  });

  it('says once that a slip waits for its printer, and that it will print', async () => {
    sendNetwork.mockResolvedValue({ ok: false, error: 'ECONNREFUSED' } as any);
    const r = await dispatchTicket(slip('PAYMENT'), oneReceiptPrinter, keep);
    expect(r).toMatchObject({ ok: false, willRetry: true });
    expect(notice.queued).toHaveBeenCalledTimes(1);
    expect(notice.queued.mock.calls[0][0]).toMatchObject({ printerId: 'r' });
    expect(notice.failed).not.toHaveBeenCalled();
  });

  it('does not promise a slip the retry queue could not take', async () => {
    sendNetwork.mockResolvedValue({ ok: false, error: 'ECONNREFUSED' } as any);
    printJobCreate.mockRejectedValue(new Error('database is locked'));
    const r = await dispatchTicket(slip('ORDER'), oneReceiptPrinter, keep);
    expect(r).toMatchObject({ ok: false, willRetry: false });
    expect(notice.failed).toHaveBeenCalledTimes(1);
  });

  it('leaves a report to whoever asked for it', async () => {
    sendNetwork.mockResolvedValue({ ok: false, error: 'out of paper' } as any);
    const r = await dispatchTicket(slip('Z_REPORT'), oneReceiptPrinter, keep);
    expect(r.ok).toBe(false);
    expect(printJobCreate).not.toHaveBeenCalled();
    expect(notice.failed).not.toHaveBeenCalled();
  });

  it('says that no printer is set up, for slips but not for a quiet try', async () => {
    await dispatchTicket(slip('ORDER'), {} as any, keep);
    expect(notice.noPrinter).toHaveBeenCalledTimes(1);
    await dispatchTicket(slip('ORDER'), {} as any);
    expect(notice.noPrinter).toHaveBeenCalledTimes(1);
  });

  it('keeps a slip whose background print broke down before a printer', async () => {
    const broken = Object.defineProperty(slip('ORDER'), 'items', {
      get: () => {
        throw new Error('unreadable order');
      },
    });
    const done = await new Promise<any>((resolve) =>
      fireDispatchTicket(broken, oneReceiptPrinter, keep, resolve),
    );
    expect(done.ok).toBe(false);
    expect((printJobCreate.mock.calls[0][0] as any).data).toMatchObject({
      status: 'FAILED',
      printerProfileId: 'r',
    });
    expect(notice.failed).toHaveBeenCalledTimes(1);
  });

  it('routed ORDER: only re-enqueues the bucket whose printer failed', async () => {
    // Bar OK, kitchen offline → exactly one RETRY row, for the kitchen.
    sendNetwork.mockImplementation(async (ip: string, ..._rest: unknown[]) =>
      ip === '10.0.0.2' ? { ok: false, error: 'ECONNREFUSED' } : { ok: true },
    );
    await dispatchTicket(
      {
        area: 'A',
        tableLabel: 'T1',
        items: [
          { name: 'pizza', qty: 1, unitPrice: 1, categoryName: 'food' },
          { name: 'beer', qty: 1, unitPrice: 1, categoryName: 'drinks' },
        ],
        meta: { kind: 'ORDER' },
      } as any,
      {
        printers: [
          {
            id: 'kitchen',
            name: 'Kitchen',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.2',
            port: 9100,
          },
          {
            id: 'bar',
            name: 'Bar',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.3',
            port: 9100,
          },
          {
            id: 'receipt',
            name: 'Receipt',
            enabled: true,
            mode: 'NETWORK',
            ip: '10.0.0.1',
            port: 9100,
          },
        ],
        printerRouting: {
          enabled: true,
          receiptPrinterId: 'receipt',
          categories: { food: 'kitchen', drinks: 'bar' },
        },
      } as any,
      { retries: 0, persistRetryOnTransientFailure: true },
    );
    expect(printJobCreate).toHaveBeenCalledTimes(1);
    const data = (printJobCreate.mock.calls[0][0] as any).data;
    expect(data.status).toBe('RETRY');
    expect(data.printerProfileId).toBe('kitchen');
    // The persisted payload should be the kitchen-only bucket — its
    // items list should have 1 entry (pizza), not the original 2.
    expect((data.payloadJson as any).items).toHaveLength(1);
    expect((data.payloadJson as any).items[0].name).toBe('pizza');
  });
});

describe('payments skip a receipt printer that just timed out', () => {
  const settings = {
    printers: [
      {
        id: 'r',
        name: 'R',
        enabled: true,
        mode: 'NETWORK',
        ip: '10.0.0.1',
        port: 9100,
      },
    ],
  } as any;
  const payment = {
    area: 'A',
    tableLabel: 'T1',
    items: [],
    meta: { kind: 'PAYMENT' },
  } as any;
  const opts = {
    retries: 0,
    persistRetryOnTransientFailure: true,
    skipIfPrinterDown: true,
  };

  it('queues the next receipt without another connect attempt', async () => {
    sendNetwork.mockImplementation(async (..._args: unknown[]) => ({
      ok: false,
      error: 'connect ETIMEDOUT',
    }));
    const first = await dispatchTicket(payment, settings, opts);
    expect(first.ok).toBe(false);
    expect(sendNetwork).toHaveBeenCalledTimes(1);
    expect(printerRecentlyDown('r')).toBe(true);

    const second = await dispatchTicket(payment, settings, opts);
    expect(second.ok).toBe(false);
    expect(sendNetwork).toHaveBeenCalledTimes(1);
    // Both receipts are on the retry queue.
    expect(printJobCreate).toHaveBeenCalledTimes(2);
    expect((printJobCreate.mock.calls[1][0] as any).data.status).toBe('RETRY');
  });

  it('the retry loop still probes, and a success clears the mark', async () => {
    sendNetwork.mockImplementationOnce(async (..._args: unknown[]) => ({
      ok: false,
      error: 'ECONNREFUSED',
    }));
    await dispatchTicket(payment, settings, opts);
    expect(printerRecentlyDown('r')).toBe(true);

    // No skipIfPrinterDown: the station loop's call reaches the printer.
    const retry = await dispatchTicket(payment, settings, { retries: 0 });
    expect(retry.ok).toBe(true);
    expect(printerRecentlyDown('r')).toBe(false);
    expect((await dispatchTicket(payment, settings, opts)).ok).toBe(true);
  });

  it('does not mark the printer for errors waiting cannot fix', async () => {
    sendNetwork.mockImplementation(async (..._args: unknown[]) => ({
      ok: false,
      error: 'out of paper',
    }));
    await dispatchTicket(payment, settings, opts);
    expect(printerRecentlyDown('r')).toBe(false);
  });

  it('after the hold, one payment probes while the rest still skip', async () => {
    sendNetwork.mockImplementation(async (..._args: unknown[]) => ({
      ok: false,
      error: 'ECONNREFUSED',
    }));
    await dispatchTicket(payment, settings, opts);
    const later = Date.now() + PRINTER_DOWN_HOLD_MS + 1;
    expect(printerRecentlyDown('r', later)).toBe(false);
    expect(printerRecentlyDown('r', later)).toBe(true);
    expect(printerRecentlyDown('r', later)).toBe(true);
  });
});

describe('nextPendingRetryAt', () => {
  it('reports an overdue backlog so the loop does not nap for 5 minutes', async () => {
    const overdue = new Date(Date.now() - 60_000);
    printJobFindFirst.mockResolvedValueOnce({ nextAttemptAt: overdue } as any);
    expect(await nextPendingRetryAt()).toEqual(overdue);
    const where = (printJobFindFirst.mock.calls[0] as any[])[0].where;
    expect(where).toEqual({ status: 'RETRY' });
  });

  it('treats a row with no time as due now, and no rows as nothing', async () => {
    printJobFindFirst.mockResolvedValueOnce({ nextAttemptAt: null } as any);
    expect((await nextPendingRetryAt())!.getTime()).toBe(0);
    printJobFindFirst.mockResolvedValueOnce(null as any);
    expect(await nextPendingRetryAt()).toBeNull();
  });
});
