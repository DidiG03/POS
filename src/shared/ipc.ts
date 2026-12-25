import { z } from 'zod';
import type { TableMergeGroup } from './tableMerge';
import type { KdsFloorOrder } from './kdsFloorOrders';
import { SALARY_PERIODS, type SalaryPeriod } from './staffSalary';
import type { PrintRouteDTO } from './printRoutes';

export type { SalaryPeriod } from './staffSalary';

export type { TableMergeGroup } from './tableMerge';
export type { PrintRouteDTO } from './printRoutes';

export type UserRole =
  | 'ADMIN'
  | 'CASHIER'
  | 'WAITER'
  | 'KP'
  | 'CHEF'
  | 'HEAD_CHEF'
  | 'FOOD_RUNNER'
  | 'HOST'
  | 'BUSSER'
  | 'BARTENDER'
  | 'BARBACK'
  | 'CLEANER';

export interface UserDTO {
  id: number;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  salaryAmount?: number | null;
  salaryPeriod?: SalaryPeriod | null;
  /**
   * Opaque proof that this identity was established by a real PIN check,
   * returned only by `loginWithPin`. The renderer persists it alongside the
   * session and replays it through `resumeSession` after a restart; the main
   * process will not honour a role claim without it. Never displayed, never
   * sent anywhere but back over IPC.
   */
  sessionToken?: string;
}

/** What `resumeSession` reports back when a stored token is still good. */
export interface ResumedSessionDTO {
  id: number;
  displayName: string;
  role: UserRole;
  active: boolean;
  expiresAt: number;
}

export type LicenseEdition = 'RESTAURANT' | 'STORE';

export interface SettingsDTO {
  restaurantName: string;
  businessInfo?: {
    address?: string;
    phone?: string;
    email?: string;
    website?: string;
    /** Set in the setup wizard: the fiscal rules that apply. */
    country?: 'AL' | 'UK';
    /** NIPT (Albania) or VAT number (UK). */
    taxId?: string;
  };
  /** Setup wizard progress (`@shared/setupWizard`). */
  setupWizard?: Record<string, unknown>;
  /** When the setup wizard's easyPos DEMO test last succeeded. */
  setupFiscalTestedAt?: string;
  currency: string;
  defaultVatRate: number;
  preferences?: {
    /** UI locale for the venue (`sq` = Albanian). Stored for consistency; translations can grow over time. */
    language?: 'en' | 'sq';
    /** Till appearance. Default dark. */
    theme?: 'light' | 'dark';
    serviceCharge?: {
      enabled?: boolean;
      mode?: 'PERCENT' | 'AMOUNT';
      value?: number; // percent or fixed amount (same currency)
    };
    /**
     * Record waiter/staff clock-in and clock-out. Default true (current
     * behaviour). When false, staff log in without starting a shift.
     */
    captureClockInOut?: boolean;
    /**
     * After a waiter clocks out, refuse another clock-in until `hours`
     * have passed. Only applies when captureClockInOut is on.
     */
    blockShiftReopen?: {
      enabled?: boolean;
      hours?: 2 | 4 | 8 | 12 | 24;
    };
    autoCloseShift?: {
      enabled?: boolean;
      hours?: 12 | 24;
    };
    /**
     * Staff enter the cash they hold when they clock out (a blind count);
     * the shift slip and an admin notice compare it with their cash sales.
     */
    cashCountAtClockOut?: boolean;
    /**
     * A table open longer than `hours`: remind the admins and the waiter
     * once per sitting (default), or void its unpaid lines automatically.
     */
    overdueTables?: {
      hours?: number;
      action?: 'remind' | 'void';
    };
  };
  // Multi-printer support (recommended). Backward compatible with legacy `printer`.
  printers?: PrinterProfileDTO[];
  printerRouting?: {
    enabled?: boolean;
    // Which printer prints customer receipts (PAYMENT)
    receiptPrinterId?: string;
    // ORDER items whose category is not on any routing.
    fallbackPrinterId?: string;
    // For ORDER slips: route by station (KITCHEN/BAR/DESSERT) and/or a fallback.
    station?: Partial<Record<'KITCHEN' | 'BAR' | 'DESSERT' | 'ALL', string>>;
    /**
     * Named ticket definitions. Categories belong to a routing, not a
     * printer. Multiple routings may share a printer and still print as
     * separate ORDER slips.
     */
    routes?: PrintRouteDTO[];
    /**
     * @deprecated categoryId | name → printerProfileId. Used only when
     * `routes` is absent (migrated into one routing per printer).
     */
    categories?: Record<string, string>;
  };
  printer?: {
    mode?: 'NETWORK' | 'SYSTEM' | 'SERIAL';
    ip?: string;
    port?: number;
    // System/USB printing via OS printer queue (recommended for USB-connected printers)
    deviceName?: string;
    silent?: boolean; // default true
    // macOS/Linux: send raw ESC/POS bytes via CUPS (bypasses PostScript drivers)
    systemRawEscpos?: boolean;
    // Serial ESC/POS printing (RS-232/USB-serial adapters)
    serialPath?: string; // e.g. COM3 (Windows) or /dev/tty.usbserial-XXXX (macOS)
    baudRate?: number; // e.g. 19200
    dataBits?: 7 | 8;
    stopBits?: 1 | 2;
    parity?: 'none' | 'even' | 'odd';
    usbVendorId?: number;
    usbProductId?: number;
  };
  enableAdmin?: boolean;
  /** Paid plan for this till. Store has no reservations. */
  licenseEdition?: LicenseEdition | null;
  /** Present only in unpackaged `npm run dev`. Omitted from production builds. */
  devEditionSwitch?: boolean;
  tableAreas?: TableAreaDTO[];
  /** Crash reports to the developer; on unless turned off. */
  /** Automatic backups (`autoBackup.ts`); off unless `auto` is true. */
  backups?: {
    auto?: boolean;
    onZ?: boolean;
    everyHours?: number;
    folder?: string;
    keep?: number;
  };
  privacy?: {
    crashReports?: boolean;
    /** Months a reservation guest's name, phone and note are kept (`guestDataRetention.ts`). */
    reservationGuestMonths?: number;
  };
  security?: {
    allowLan?: boolean;
    requirePairingCode?: boolean;
    pairingCode?: string;
    /**
     * Back to the PIN pad after this many minutes without a touch, on the
     * till, phones and the Admin app. 0 is off; default 10.
     */
    idleLockMinutes?: 0 | 2 | 5 | 10 | 15 | 30;
  };
  /**
   * Desktop host process. Closing the till window keeps this app (and the
   * LAN API tablets depend on) running in the tray until someone Quits.
   */
  host?: {
    /** Start this app when the computer signs in. Default true. */
    openAtLogin?: boolean;
  };
  /** Albanian fiskalizimi via certified middleware (e.g. easyPos). */
  fiscal?: {
    enabled?: boolean;
    provider?: 'easypos';
    /** Local: http://127.0.0.1:8080 — Cloud: https://api.dev.easypos.al/fiscalisation-service/v1 */
    baseUrl?: string;
    /** Stored on the POS host only; redacted from settings:get. */
    authToken?: string;
    /** Set by settings:get when a token is saved (renderer never sees the token). */
    authTokenConfigured?: boolean;
    /** Cloud API only — sent as `integration-app` header. */
    integrationApp?: string;
    defaultOperatorId?: string;
    /** Unit of measure sent as soldIn (easyPos catalog must include it). */
    defaultSoldIn?: string;
    /** Used only for lines with no menu SKU (service charge, discounts, uncoded items). Never overwrites a real SKU. */
    cloudFallbackArticleId?: string;
    /** ALL per 1 EUR (Kursi EUR). Edited under Preferences; sent as currency.exRate to easyPos when POS currency is EUR. */
    eurExchangeRate?: number;
    /**
     * Cash in the drawer at the start of a business day, in ALL.
     *
     * Declared to the tax service once per day per fiscal device, before
     * the first cash invoice — `POST /balance/initiate`. Without it, cash
     * invoices are refused with the "daily balance not reported" fault.
     *
     * Defaults to 0, which is the truth for a till that keeps no float. A
     * venue that does start with cash must set it, because the declared
     * figure is a statement about the drawer and not a formality.
     */
    openingFloat?: number;
    /**
     * Rate against ALL per currency code. Any non-ALL currency needs one;
     * `eurExchangeRate` is the legacy single-currency form of this.
     */
    exchangeRates?: Record<string, number>;
    /**
     * VAT band configuration.
     *
     * The API publishes no rate→code lookup, so the mapping is ours. It
     * cannot be derived from the rate alone: 0% is band A (seller outside
     * the VAT scheme), C (exempt supply) or J (export), and only
     * configuration knows which.
     */
    vat?: {
      /** Seller is not VAT registered: every line is filed as band A. */
      nonVatBusiness?: boolean;
      /**
       * Which zero band a 0% line means here. `C` (exempt) for a
       * VAT-registered seller, `A` for one outside the scheme.
       */
      zeroRateCode?: 'A' | 'C';
      /** Overrides the statutory bands (B=20%, D=10%, E=6%). */
      bands?: Array<{ code: 'A' | 'B' | 'C' | 'D' | 'E' | 'J'; rate: number }>;
    };
  };
  /** Kitchen Display System host-level settings. */
  kds?: {
    /** Master switch. Missing/true keeps KDS on; false stops all kitchen routing. */
    enabled?: boolean;
    enabledStations?: Array<'KITCHEN' | 'BAR' | 'DESSERT'>;
    /**
     * Per-station routing switch. When a station is set to `false`, its items
     * are no longer fanned out to any KDS screen. Missing/true means enabled.
     */
    stations?: Partial<Record<'KITCHEN' | 'BAR' | 'DESSERT', boolean>>;
    /**
     * Two-stage "cooker" kitchen flow. When true, KITCHEN items must be
     * bumped on the cooker screen before the main screen can finalise them.
     */
    cookerEnabled?: boolean;
  };
}

export interface PrinterProfileDTO {
  id: string; // stable id used by routing
  name: string;
  enabled?: boolean;
  mode?: 'NETWORK' | 'SYSTEM' | 'SERIAL';
  ip?: string;
  port?: number;
  deviceName?: string;
  silent?: boolean;
  systemRawEscpos?: boolean;
  serialPath?: string;
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  /** Thermal roll width. 80mm = 48 columns (Font A); 58mm = 32 columns. */
  paperWidthMm?: 58 | 80;
}

export interface TableAreaDTO {
  name: string;
  count: number;
}

/**
 * Sidecar metadata attached to every print payload. The renderer pieces
 * this together when sending an order or a payment, the dispatcher
 * reads it to decide layout (header style, hide prices, station label),
 * and the api.ts /print/ticket route reads it to detect payments and
 * record anti-theft signals. Keep this list in sync with what
 * `OrderPage.tsx` actually sends.
 */
export interface TicketPrintMeta {
  // What kind of slip this is. Affects header style + which side effects fire.
  kind?: 'ORDER' | 'PAYMENT' | 'RECEIPT' | 'SHIFT_CLOSE';
  /** Populated when kind === 'SHIFT_CLOSE' — shift-end summary slip. */
  shiftSummary?: {
    waiterName: string;
    openedAtIso: string;
    closedAtIso: string;
    orders: number;
    revenueNet: number;
    revenueVat: number;
    revenueGross: number;
    vatEnabled: boolean;
    byMethod: { method: string; amount: number }[];
  };
  // Originating user (used for notifications + anti-theft attribution).
  userId?: number;
  // Optional station hint set by the routing splitter ("KITCHEN" | "BAR" | "ALL").
  station?: string;
  // Human label for routed-order slips (the routing name, e.g. "Grill").
  routeLabel?: string;
  /** Kitchen course banner on ORDER slips ("Course 2"). Omitted on bar-only fires. */
  courseLabel?: string;
  /** Guest-check / payment banner ("Seat 2") when settling by seat. */
  seatLabel?: string;
  /**
   * Seat payments keep the table open until the last unpaid seat.
   * Missing means close (legacy full-table payment).
   */
  closeTable?: boolean;
  // Suppress money columns on order slips that go to the kitchen.
  hidePrices?: boolean;
  // Default true; set false for VAT-exempt receipts.
  vatEnabled?: boolean;

  // ---- Payment metadata (only on kind === 'PAYMENT') ----------------
  method?: string;
  paymentMethod?: string;
  paidAt?: string;
  totalBefore?: number;
  totalAfter?: number;
  total?: number;

  // ---- Discount metadata (only when a discount was applied) ---------
  discountType?: 'PERCENT' | 'AMOUNT';
  discountValue?: number;
  discountAmount?: number;
  discountReason?: string;
  managerApprovedByName?: string;

  // ---- Service charge metadata --------------------------------------
  serviceChargeEnabled?: boolean;
  serviceChargeApplied?: boolean;
  serviceChargeMode?: 'PERCENT' | 'AMOUNT';
  serviceChargeValue?: number;
  serviceChargeAmount?: number;

  /**
   * Present only when the client's claimed total disagreed with the
   * host's recomputation. The printed figures are always the host's;
   * this preserves what was claimed so the divergence is auditable.
   */
  totalsMismatch?: {
    claimedTotal: number | null;
    computedTotal: number;
    delta: number;
    detail: string;
    at: string;
  };

  // ---- Fiscal metadata (only when fiskalizimi is enabled) ------------
  fiscalEnabled?: boolean;
  fiscalNslf?: string;
  fiscalNivf?: string;
  /** EIC — present only for electronic invoices. */
  fiscalEic?: string;
  fiscalLink?: string;
  /** Provider QR payload when it is a URL or CIS string, not a PDF. */
  fiscalQrCode?: string;
  /** Seller NIPT used in the CIS verification QR. */
  fiscalTin?: string;
  /** The lekë total the invoice was filed for; printed as the LEK total. */
  fiscalTotalLek?: number;
  /** Set when the invoice was filed after the sale (deferred). */
  fiscalFiledLateAt?: string;
  /**
   * The registered invoice's number and codes (number, business unit, TCR,
   * operator, software), printed under FISKALIZUAR.
   */
  fiscalDoc?: {
    invoiceNumber?: string;
    businessUnitCode?: string;
    tcrCode?: string;
    operatorCode?: string;
    softwareCode?: string;
    sellerNuis?: string;
  };
  fiscalWarning?: string;
  fiscalStatus?: string;
}

export const LoginWithPinInputSchema = z.object({
  pin: z.string().min(1).max(6),
  userId: z.number().optional(),
  pairingCode: z.string().min(4).max(12).optional(),
});

export const CreateUserInputSchema = z.object({
  displayName: z.string().min(1),
  role: z.enum([
    'ADMIN',
    'CASHIER',
    'WAITER',
    'KP',
    'CHEF',
    'HEAD_CHEF',
    'FOOD_RUNNER',
    'HOST',
    'BUSSER',
    'BARTENDER',
    'BARBACK',
    'CLEANER',
  ]),
  pin: z.string().min(1).max(6),
  active: z.boolean().optional().default(true),
  salaryAmount: z.number().nonnegative().nullable().optional(),
  salaryPeriod: z.enum(SALARY_PERIODS).nullable().optional(),
});
export type CreateUserInput = z.infer<typeof CreateUserInputSchema>;

export const UpdateUserInputSchema = z.object({
  id: z.number(),
  displayName: z.string().min(1).optional(),
  role: z
    .enum([
      'ADMIN',
      'CASHIER',
      'WAITER',
      'KP',
      'CHEF',
      'HEAD_CHEF',
      'FOOD_RUNNER',
      'HOST',
      'BUSSER',
      'BARTENDER',
      'BARBACK',
      'CLEANER',
    ])
    .optional(),
  pin: z.string().min(1).max(6).optional(),
  active: z.boolean().optional(),
  salaryAmount: z.number().nonnegative().nullable().optional(),
  salaryPeriod: z.enum(SALARY_PERIODS).nullable().optional(),
});
export type UpdateUserInput = z.infer<typeof UpdateUserInputSchema>;

export const DeleteUserInputSchema = z.object({
  id: z.number(),
  hard: z.boolean().optional().default(false),
});
export type DeleteUserInput = z.infer<typeof DeleteUserInputSchema>;

export const SetPrinterInputSchema = z.object({
  mode: z.enum(['NETWORK', 'SYSTEM', 'SERIAL']).optional(),
  ip: z
    .string()
    .regex(/^\d{1,3}(?:\.\d{1,3}){3}$/u, 'Invalid IPv4 address')
    .optional(),
  port: z.number().int().positive().optional(),
  deviceName: z.string().min(1).optional(),
  silent: z.boolean().optional(),
  systemRawEscpos: z.boolean().optional(),
  serialPath: z.string().min(1).optional(),
  baudRate: z.number().int().positive().optional(),
  dataBits: z.union([z.literal(7), z.literal(8)]).optional(),
  stopBits: z.union([z.literal(1), z.literal(2)]).optional(),
  parity: z.enum(['none', 'even', 'odd']).optional(),
  usbVendorId: z.number().int().optional(),
  usbProductId: z.number().int().optional(),
});
export type SetPrinterInput = z.infer<typeof SetPrinterInputSchema>;

export interface SystemPrinterDTO {
  name: string;
  isDefault?: boolean;
  status?: number;
  description?: string;
}

/** A receipt printer found by scanning the local LAN (TCP 9100/515 + mDNS). */
export interface NetworkPrinterDTO {
  ip: string;
  port: number;
  name: string;
  source: 'mdns' | 'tcp';
}

// Menu DTOs and contracts
export interface MenuItemDTO {
  id: number;
  name: string;
  sku: string;
  price: number;
  vatRate: number;
  active: boolean;
  categoryId: number;
  isKg?: boolean;
  station?: 'KITCHEN' | 'BAR' | 'DESSERT';
  /** OK = normal; LOW = yellow warning; OUT = unavailable on waiter menu. */
  stockLevel?: 'OK' | 'LOW' | 'OUT';
  /** Whole units left today while LOW (optional legacy warning-only LOW when omitted). */
  stockRemaining?: number | null;
  /** What the store paid per unit (sum of costBreakdown when that is set). */
  costPrice?: number | null;
  /** Optional cost split, e.g. purchase + packaging. */
  costBreakdown?: { id: string; label: string; amount: number }[] | null;
}

export interface MenuCategoryDTO {
  id: number;
  name: string;
  sortOrder: number;
  active: boolean;
  color?: string | null;
  /** Icon id from `categoryIcon.ts`. Null = guess from the name. */
  icon?: string | null;
  kdsStation?: 'KITCHEN' | 'BAR' | 'DESSERT' | null;
  items: MenuItemDTO[];
}

export const KdsStationSchema = z.enum(['KITCHEN', 'BAR', 'DESSERT']);

export const CreateMenuCategoryInputSchema = z.object({
  name: z.string().min(1),
  sortOrder: z.number().int().min(0).optional(),
  color: z.string().optional().nullable(),
  icon: z.string().max(40).optional().nullable(),
  active: z.boolean().optional(),
  kdsStation: KdsStationSchema.nullable().optional(),
});
export type CreateMenuCategoryInput = z.infer<
  typeof CreateMenuCategoryInputSchema
>;

export const UpdateMenuCategoryInputSchema = z.object({
  id: z.number(),
  name: z.string().min(1).optional(),
  sortOrder: z.number().int().min(0).optional(),
  color: z.string().optional().nullable(),
  icon: z.string().max(40).optional().nullable(),
  active: z.boolean().optional(),
  kdsStation: KdsStationSchema.nullable().optional(),
});
export type UpdateMenuCategoryInput = z.infer<
  typeof UpdateMenuCategoryInputSchema
>;

const MenuItemCostLineSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  amount: z.number().finite().min(0),
});

export const CreateMenuItemInputSchema = z.object({
  categoryId: z.number(),
  name: z.string().min(1),
  sku: z.string().optional(),
  price: z.number().nonnegative(),
  vatRate: z.number().min(0).max(1).optional(),
  active: z.boolean().optional(),
  isKg: z.boolean().optional(),
  station: z.enum(['KITCHEN', 'BAR', 'DESSERT']).optional(),
  stockLevel: z.enum(['OK', 'LOW', 'OUT']).optional(),
  stockRemaining: z
    .union([z.null(), z.coerce.number().int().min(0)])
    .optional(),
  costPrice: z.union([z.null(), z.coerce.number().finite().min(0)]).optional(),
  costBreakdown: z
    .union([z.null(), z.array(MenuItemCostLineSchema)])
    .optional(),
});
export type CreateMenuItemInput = z.infer<typeof CreateMenuItemInputSchema>;

export const UpdateMenuItemInputSchema = z.object({
  id: z.number(),
  categoryId: z.number().optional(),
  name: z.string().min(1).optional(),
  sku: z.string().optional(),
  price: z.number().nonnegative().optional(),
  vatRate: z.number().min(0).max(1).optional(),
  active: z.boolean().optional(),
  isKg: z.boolean().optional(),
  station: z.enum(['KITCHEN', 'BAR', 'DESSERT']).optional(),
  stockLevel: z.enum(['OK', 'LOW', 'OUT']).optional(),
  stockRemaining: z
    .union([z.null(), z.coerce.number().int().min(0)])
    .optional(),
  costPrice: z.union([z.null(), z.coerce.number().finite().min(0)]).optional(),
  costBreakdown: z
    .union([z.null(), z.array(MenuItemCostLineSchema)])
    .optional(),
});
export type UpdateMenuItemInput = z.infer<typeof UpdateMenuItemInputSchema>;

export interface ApiMenu {
  listCategoriesWithItems(): Promise<MenuCategoryDTO[]>;
  createCategory(input: CreateMenuCategoryInput): Promise<{ id: number }>;
  updateCategory(input: UpdateMenuCategoryInput): Promise<boolean>;
  deleteCategory(id: number): Promise<boolean>;
  createItem(input: CreateMenuItemInput): Promise<{ id: number; sku: string }>;
  updateItem(input: UpdateMenuItemInput): Promise<boolean>;
  deleteItem(id: number): Promise<boolean>;
}

export type UserFiscalResult =
  | { ok: true; enabled: boolean; changed: boolean }
  | {
      ok: false;
      code: 'WRONG_PIN' | 'NOT_FOUND' | 'INVALID' | 'LOCKED';
      lockedForMs?: number;
      attemptsLeft?: number;
    };

export interface ApiAuth {
  loginWithPin(
    pin: string,
    userId?: number,
    pairingCode?: string,
  ): Promise<UserDTO | null>;
  /**
   * Read (no `enabled`) or set fiskalizimi for one staff member's payments.
   * Needs an admin's PIN, checked by the till. Till only: opened from its
   * header by holding the name for five seconds.
   */
  manageUserFiscal?(input: {
    userId: number;
    managerPin: string;
    enabled?: boolean;
  }): Promise<UserFiscalResult>;
  /**
   * `approves`: what the manager is approving (`approvalPurpose.ts`); the
   * approval then covers only that.
   */
  verifyManagerPin(
    pin: string,
    approves?: import('./approvalPurpose').PaymentApprovalPurpose,
  ): Promise<{
    ok: boolean;
    userId?: number;
    userName?: string;
    /** Approvals at this till are locked for this long (many wrong PINs). */
    lockedForMs?: number;
    // Short-lived token proving manager/admin approval.
    approvalToken?: string;
  }>;
  logoutAdmin(): Promise<boolean>;
  /**
   * Re-bind a persisted session to this window. Resolves to null when the
   * token is unknown, expired, or its account has since been disabled — the
   * caller should then clear its stored session and show the login screen.
   */
  resumeSession(token: string): Promise<ResumedSessionDTO | null>;
  /** Drop this window's session in the main process (sign out). */
  endSession(): Promise<boolean>;
  createUser(input: CreateUserInput): Promise<UserDTO>;
  listUsers(input?: { includeAdmins?: boolean }): Promise<UserDTO[]>;
  /**
   * Phones and tablets only: pair with the till's pairing code so the staff
   * list can be read before sign-in. The till itself has no such step.
   */
  pairDevice?(pairingCode: string): Promise<boolean>;
  updateUser(input: UpdateUserInput): Promise<UserDTO>;
  deleteUser(input: DeleteUserInput): Promise<boolean>;
}

export interface ApiNetwork {
  getIps(): Promise<string[]>;
}

export interface ApiRequests {
  create(input: {
    requesterId: number;
    ownerId: number;
    area: string;
    tableLabel: string;
    items: any[];
    note?: string | null;
  }): Promise<boolean>;
  listForOwner(ownerId: number): Promise<
    Array<{
      id: number;
      area: string;
      tableLabel: string;
      requesterId: number;
      items: any[];
      note?: string | null;
      createdAt: string;
    }>
  >;
  approve(id: number, ownerId: number): Promise<boolean>;
  reject(id: number, ownerId: number): Promise<boolean>;
  pollApprovedForTable(
    ownerId: number,
    area: string,
    tableLabel: string,
  ): Promise<Array<{ id: number; items: any[]; note?: string | null }>>;
  markApplied(ids: number[]): Promise<boolean>;
  /** The signed-in waiter's own requests for a table, newest first. */
  listMine?(
    area: string,
    tableLabel: string,
  ): Promise<
    Array<{ id: number; status: string; lineIds: string[]; createdAt: string }>
  >;
}

// Shifts
export interface ShiftDTO {
  id: number;
  openedAt: string;
  closedAt?: string | null;
  openedById: number;
  closedById?: number | null;
}

/**
 * Returned when `clockOut` is refused because the waiter still owns
 * tables that are open on the floor. The renderer should toast the
 * `error` message and keep the user logged in so they can close or
 * transfer the listed tables before clocking out.
 */
export interface ClockOutBlockedDTO {
  ok: false;
  error: string;
  /**
   * `CASH_COUNT_REQUIRED`: the venue counts cash at clock-out; ask for the
   * amount and call `clockOut` again with `cashCounted`.
   */
  code: 'OPEN_TABLES_OWNED' | 'CASH_COUNT_REQUIRED';
  openTables?: { area: string; label: string }[];
}

/** Waiter closed a shift and reopen is blocked until `reopenAt`. */
export interface ClockInBlockedDTO {
  ok: false;
  error: string;
  code: 'SHIFT_REOPEN_BLOCKED';
  reopenAt: string;
}

export interface ApiShifts {
  getOpen(userId: number): Promise<ShiftDTO | null>;
  clockIn(userId: number): Promise<ShiftDTO | ClockInBlockedDTO | null>;
  clockOut(
    userId: number,
    opts?: { cashCounted?: string | number },
  ): Promise<ShiftDTO | ClockOutBlockedDTO | null>;
  listOpen(): Promise<number[]>; // userIds with open shifts
}

export interface ApiSettings {
  get(): Promise<SettingsDTO>;
  update(input: Partial<SettingsDTO>): Promise<SettingsDTO>;
  testPrint(): Promise<boolean>;
  setPrinter(input: SetPrinterInput): Promise<SettingsDTO>;
  testPrintVerbose?(): Promise<TestPrintResult>;
  // Print a Hello-World test payload to a specific profile WITHOUT touching
  // the saved settings — used by the "Test print" button on each profile
  // card so an admin can validate the printer config before saving.
  testPrintProfile?(profile: PrinterProfileDTO): Promise<TestPrintResult>;
  listPrinters?(): Promise<SystemPrinterDTO[]>;
  /** Scan this LAN for ESC/POS printers (TCP 9100 / 515 and mDNS). */
  scanNetworkPrinters?(): Promise<NetworkPrinterDTO[]>;
  listSerialPorts?(): Promise<
    {
      path: string;
      manufacturer?: string;
      serialNumber?: string;
      vendorId?: string;
      productId?: string;
    }[]
  >;
  /**
   * Declare cash to the tax service: the counted opening float, cash put
   * in or taken out (lekë). Admins only.
   */
  declareCash?(input: {
    kind: 'opening' | 'deposit' | 'withdraw';
    amount: number;
    requestKey?: string;
  }): Promise<
    | { ok: true; kind: string; docId: string; fcdc?: string }
    | { ok: false; error: string; docId?: string }
  >;
  /** Ping the configured fiscal middleware (easyPos local API). */
  testFiscalConnection?(): Promise<{
    ok: boolean;
    message?: string;
    messageKey?: string;
  }>;
  getFiscalTokenHint?(): Promise<{
    configured: boolean;
    suffix?: string;
    tokenId?: string;
    deviceTail?: string;
  }>;
  testFiscalMinimalInvoice?(): Promise<{ ok: boolean; message?: string }>;
  /** Payments whose fiscal outcome could not be determined. */
  listFiscalReviews?(): Promise<FiscalReviewDTO[]>;
  /**
   * Record what an admin found in easyPos. `registered` means the invoice
   * exists there, so the sale must never be sent again; `retry` means it
   * does not, so the payment is released for another attempt.
   */
  resolveFiscalReview?(input: {
    idempotencyKey: string;
    resolution: 'retry' | 'registered' | 'corrected';
    nslf?: string;
    nivf?: string;
    /**
     * `retry` only: the reviewer looked the docId up in easyPos and it is
     * not there. Required when the till uses the local middleware, which
     * cannot be asked; on the cloud API easyPos is asked anyway.
     */
    confirmedNotFiled?: boolean;
  }): Promise<{ ok: boolean; error?: string; code?: string; outcome?: string }>;
}

export type TestPrintResult = { ok: boolean; error?: string };

export interface ApiOffline {
  getStatus(): Promise<{ queued: number }>;
}

export type LicenseStatus = 'ACTIVE' | 'PAST_DUE' | 'PAUSED';

export interface LicenseStatusDTO {
  required: boolean;
  licensed: boolean;
  email?: string;
  key?: string;
  status?: LicenseStatus;
  currentPeriodEnd?: string | null;
  message?: string | null;
  billingConfigured: boolean;
  edition?: LicenseEdition;
  devEditionSwitch?: boolean;
}

export interface LicensePlanQuote {
  amount: number;
  currency: string;
  interval: string;
  formatted: string;
}

export interface LicensePlansDTO {
  restaurant: LicensePlanQuote | null;
  store: LicensePlanQuote | null;
}

export interface LicenseCheckoutInput {
  email: string;
  name?: string;
  phone?: string;
  businessName?: string;
  edition?: LicenseEdition;
}

export interface ApiLicense {
  getStatus(): Promise<LicenseStatusDTO>;
  getPlans(): Promise<LicensePlansDTO>;
  createCheckout(input: LicenseCheckoutInput): Promise<{
    url?: string;
    alreadyLicensed?: boolean;
    emailed?: boolean;
    needsPaymentUpdate?: boolean;
    error?: string;
  }>;
  activateSession(input: { sessionId: string }): Promise<{
    ok: boolean;
    error?: string;
  }>;
  activateKey(input: { key: string }): Promise<{ ok: boolean; error?: string }>;
  restore(input: { email: string }): Promise<{
    ok: boolean;
    emailed?: boolean;
    error?: string;
    message?: string;
  }>;
  setDevEdition?(input: { edition: LicenseEdition }): Promise<{
    ok: boolean;
    edition?: LicenseEdition;
  }>;
  createPortalSession(): Promise<{ url?: string; error?: string }>;
  onUpdated?(cb: () => void): () => void;
}

export type BillingState = 'ACTIVE' | 'PAST_DUE' | 'PAUSED';

export interface BillingStatusDTO {
  status: BillingState;
  currentPeriodEnd?: string | null;
  cancelAt?: string | null;
  cancelRequestedAt?: string | null;
  pausedAt?: string | null;
  message?: string | null;
  billingEnabled?: boolean;
}

export interface ApiBilling {
  getStatus(): Promise<BillingStatusDTO>;
  // Admin-only: refresh from Stripe (best-effort) so cancellations show immediately.
  getStatusLive?(): Promise<BillingStatusDTO>;
  createCheckoutSession(): Promise<{ url?: string; error?: string }>;
  createPortalSession?(): Promise<{ url?: string; error?: string }>;
}

export interface ApiSystem {
  openExternal(url: string): Promise<boolean>;
}

export interface ApiVault {
  getStatus(): Promise<{
    state: 'disabled' | 'setup' | 'locked' | 'open' | 'broken';
    unlockMode?: 'os' | 'disabled';
    osAvailable?: boolean;
    recoveryKey?: string;
  }>;
  getPrefs?(): Promise<{
    state: 'disabled' | 'setup' | 'locked' | 'open' | 'broken';
    unlockMode: 'os' | 'disabled';
    osAvailable: boolean;
    protectionOff?: boolean;
    ledger?: 'plain' | 'encrypted' | 'none';
  }>;
  setup(): Promise<{ ok: boolean; recoveryKey?: string; error?: string }>;
  unlock(input: { secret: string }): Promise<{ ok: boolean; error?: string }>;
  ackRecovery?(): Promise<{ ok: boolean }>;
  setUnlockMode?(): Promise<{
    ok: boolean;
    error?: string;
    state?: 'disabled' | 'setup' | 'locked' | 'open' | 'broken';
    unlockMode?: 'os' | 'disabled';
    osAvailable?: boolean;
  }>;
  /** Check the ledger and rebuild it into a fresh file (keeps the old one). */
  repair?(): Promise<VaultMaintenanceResult>;
  /** Decrypt the ledger and keep Disk protection off across restarts. */
  disableProtection?(): Promise<VaultMaintenanceResult>;
  /** Turn Disk protection back on; the till restarts into its setup screen. */
  enableProtection?(): Promise<{ ok: boolean; restartRequired?: boolean }>;
}

export type VaultMaintenanceResult =
  | {
      ok: true;
      issuesFound: boolean;
      issues: string[];
      rows: number;
      backupFile: string;
    }
  | { ok: false; error: string; detail?: string; issues?: string[] };

export interface Api {
  auth: ApiAuth;
  settings: ApiSettings;
  menu: ApiMenu;
  shifts: ApiShifts;
  admin: ApiAdmin;
  kds: ApiKds;
  backups: ApiBackups;
  reports: ApiReports;
  offline: ApiOffline;
  license: ApiLicense;
  billing: ApiBilling;
  system: ApiSystem;
  layout: ApiLayout;
  covers: ApiCovers;
  tickets: ApiTickets;
  print: ApiPrint;
  notifications: ApiNotifications;
  tables: ApiTables;
  requests: ApiRequests;
  network: ApiNetwork;
  /** Header status lights (`@shared/statusLights`). */
  status?: {
    lights(): Promise<{
      lights: import('./statusLights').StatusLight[];
      reviews: number;
      at: string;
    }>;
  };
  updater: ApiUpdater;
  /** Present on the Admin LAN client so Settings → Updates can push POS/KDS. */
  hostUpdates?: ApiHostUpdates;
  reservations: ApiReservations;
  /** POS host vault. Admin Settings can read/set unlock mode over LAN. */
  vault?: ApiVault;
}

export type ReservationStatus =
  | 'BOOKED'
  | 'SEATED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export interface ReservationDTO {
  id: number;
  area: string;
  tableLabel: string | null;
  customerName: string;
  customerPhone: string | null;
  partySize: number;
  startsAt: string; // ISO booked slot
  /** When the party actually sat. Null while still BOOKED. */
  seatedAt: string | null;
  durationMin: number;
  note: string | null;
  status: ReservationStatus;
  createdById: number;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReservationCreateInput {
  area: string;
  tableLabel?: string | null;
  customerName: string;
  customerPhone?: string | null;
  partySize?: number;
  startsAtIso: string;
  durationMin?: number;
  note?: string | null;
  createdById: number;
  // Optional initial status. Defaults to BOOKED on the server. Used by the
  // walk-in / "Seat now" flow which creates the reservation already SEATED.
  status?: ReservationStatus;
}

export interface ReservationUpdateInput {
  id: number;
  // Required for authorization. The active host or admin id from the renderer.
  actorId: number;
  area?: string;
  tableLabel?: string | null;
  customerName?: string;
  customerPhone?: string | null;
  partySize?: number;
  startsAtIso?: string;
  durationMin?: number;
  note?: string | null;
}

export interface ApiReservations {
  openWindow(): Promise<boolean>;
  list(input: {
    dateIso: string; // any ISO inside the target local day
    area?: string;
  }): Promise<ReservationDTO[]>;
  create(input: ReservationCreateInput): Promise<ReservationDTO>;
  update(input: ReservationUpdateInput): Promise<ReservationDTO>;
  delete(input: { id: number; actorId: number }): Promise<boolean>;
  setStatus(input: {
    id: number;
    actorId: number;
    status: ReservationStatus;
  }): Promise<ReservationDTO>;
  listCounts(input: {
    startIso: string;
    endIso: string;
  }): Promise<Record<string, number>>;
}

export interface BackupFileDTO {
  name: string;
  bytes: number;
  createdAt: string;
}

export interface ApiBackups {
  list(): Promise<BackupFileDTO[]>;
  create(): Promise<{ ok: boolean; file?: string; error?: string }>;
  restore(input: {
    name: string;
    /** Of the till that made the backup, when `needsRecoveryKey` asks for it. */
    recoveryKey?: string;
  }): Promise<{
    ok: boolean;
    error?: string;
    needsRecoveryKey?: boolean;
    devRestartRequired?: boolean;
  }>;
  /** The last automatic backup, or null (`autoBackup.ts`). */
  autoStatus?(): Promise<{
    at: string;
    ok: boolean;
    reason: string;
    error?: string;
    file?: string;
    copied?: string;
    lastOkAt?: string;
  } | null>;
}

export interface KdsTicketDTO {
  ticketId: number;
  orderNo: number;
  area: string;
  tableLabel: string;
  waiterName?: string | null;
  firedAt: string;
  bumpedAt?: string | null;
  note?: string | null;
  items: any[];
}

export interface KdsTicketDetailDTO {
  ticketId: number;
  orderNo: number;
  area: string;
  tableLabel: string;
  waiterName?: string | null;
  firedAt: string;
  note?: string | null;
  stations: Array<{
    station: 'KITCHEN' | 'BAR' | 'DESSERT' | string;
    label: string;
    items: Array<{
      name: string;
      qty?: number;
      note?: string;
      voided?: boolean;
      bumped?: boolean;
      _idx?: number;
    }>;
  }>;
}

export interface ApiKds {
  openWindow(): Promise<boolean>;
  /** Admins: who bumped, recalled and cleared what, newest first. */
  actionLog?(limit?: number): Promise<unknown[]>;
  /** LAN kitchen displays only: pair with the till's pairing code. */
  pair?(pairingCode: string): Promise<boolean>;
  listTickets(input: {
    station: 'KITCHEN' | 'BAR' | 'DESSERT';
    status: 'NEW' | 'DONE';
    limit?: number;
    /** This screen is the cooker's display (first kitchen stage). */
    cooker?: boolean;
    /**
     * Answer `{ rows, total, fetched }` instead of the list, so the board
     * can say how many it is not showing. A till too old for this answers
     * the plain list; treat both.
     */
    withTotal?: boolean;
  }): Promise<KdsTicketDTO[]>;
  /** Waiter-station kitchen tickets. Empty when KDS is off or nothing is live. */
  listFloorOrders(): Promise<KdsFloorOrder[]>;
  bump(input: {
    station: 'KITCHEN' | 'BAR' | 'DESSERT';
    ticketId: number;
    userId?: number;
    cooker?: boolean;
  }): Promise<boolean>;
  recall(input: {
    station: 'KITCHEN' | 'BAR' | 'DESSERT';
    ticketId?: number;
    itemIdx?: number;
    cooker?: boolean;
  }): Promise<{
    ok: boolean;
    ticketId?: number | null;
    itemRecalled?: boolean;
  }>;
  bumpItem(input: {
    station: 'KITCHEN' | 'BAR' | 'DESSERT';
    ticketId: number;
    itemIdx: number;
    userId?: number;
    cooker?: boolean;
  }): Promise<boolean>;
  clearDone(input: {
    station: 'KITCHEN' | 'BAR' | 'DESSERT';
    /** A manager's PIN: clearing needs a manager (QA round 6, #8). */
    managerPin?: string;
  }): Promise<{
    ok: boolean;
    purgedDoneRows: number;
    /** `MANAGER_REQUIRED`: ask for a manager PIN and try again. */
    code?: string;
    error?: string;
  }>;
  getTicketDetail(input: {
    ticketId: number;
  }): Promise<KdsTicketDetailDTO | null>;
  /** Read the POS-host "cooker" (two-stage kitchen) master switch. */
  getCookerMode(): Promise<{ enabled: boolean }>;
  /** Toggle the POS-host "cooker" (two-stage kitchen) master switch. */
  setCookerMode(input: {
    enabled: boolean;
  }): Promise<{ ok: boolean; enabled?: boolean; error?: string }>;
  /** Prep stations enabled for routing on the POS host (admin setting). */
  getEnabledStations(): Promise<{
    enabled?: boolean;
    stations: Array<'KITCHEN' | 'BAR' | 'DESSERT'>;
  }>;
  debug(): Promise<any>;
}

// Admin overview DTOs
export interface AdminOverviewDTO {
  activeUsers: number;
  openShifts: number;
  openOrders: number;
  lowStockItems: number;
  queuedPrintJobs: number;
  lastMenuSync?: string | null;
  lastStaffSync?: string | null;
  printerIp?: string | null;
  appVersion: string;
  revenueTodayNet?: number; // without VAT
  revenueTodayVat?: number; // VAT amount
  /** When false, VAT is not applied on tickets and revenueTodayVat is 0. */
  fiscalEnabled?: boolean;
  // Total guests served today across all tables. Computed from the most
  // recent cover count saved per (area, label) for the current day.
  coversToday?: number;
  // Reservations day-summary (today, local time). All fields are optional so
  // older clients keep working; renderer should default to 0.
  reservationsTotalToday?: number;
  reservationsCoversToday?: number; // sum of partySize across non-cancelled
  reservationsAvgPartyToday?: number; // covers / parties (rounded to 1 decimal)
  reservationsByStatusToday?: {
    BOOKED?: number;
    SEATED?: number;
    COMPLETED?: number;
    NO_SHOW?: number;
    CANCELLED?: number;
  };
  // Bookings still ahead of "now" today (BOOKED only).
  reservationsUpcomingToday?: number;
  // No-show rate today, expressed as percentage 0..100. Denominator is
  // reservations whose start time has already passed today (BOOKED + SEATED +
  // COMPLETED + NO_SHOW), so it doesn't punish bookings that haven't arrived.
  reservationsNoShowRateToday?: number;
  // Next BOOKED reservation today (after now), if any.
  nextReservationToday?: {
    timeIso: string;
    customerName: string;
    partySize: number;
    area: string;
    tableLabel: string | null;
  } | null;
}

export interface AdminShiftDTO {
  id: number;
  userId: number;
  userName: string;
  openedAt: string;
  closedAt: string | null;
  durationHours: number; // rounded to 2 decimals
  isOpen: boolean;
}

export type BillEventKindDTO =
  | 'VOID_ITEM'
  | 'VOID_TICKET'
  | 'AUTO_VOID'
  | 'DISCOUNT'
  | 'SERVICE_CHARGE_REMOVED'
  | 'PRICE_CORRECTED'
  | 'BILL_PRINTED'
  | 'TABLE_CLOSED_UNPAID'
  | 'SALE_CANCELLED'
  | 'SALE_REFUNDED'
  | 'TABLE_TRANSFERRED';

export interface BillEventDTO {
  id: number;
  kind: BillEventKindDTO | string;
  area: string;
  tableLabel: string;
  actorUserId: number | null;
  actorName: string | null;
  approvedById: number | null;
  approverName: string | null;
  /** How much came off the bill, when known. */
  amount: number | null;
  reason: string | null;
  /** till | phone | auto */
  source: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface BillEventQueryDTO {
  from?: string | null;
  to?: string | null;
  kinds?: BillEventKindDTO[] | null;
  actorUserId?: number | null;
  limit?: number;
  /** Rows older than this id, for "load more". */
  beforeId?: number | null;
}

export interface SecurityLogEntry {
  timestamp: number;
  event: string;
  details: any;
}

export interface ApiAdmin {
  getOverview(): Promise<AdminOverviewDTO>;
  listShifts(input?: {
    startIso?: string;
    endIso?: string;
    /** Only the shifts open now. Older tills ignore it and send them all. */
    openOnly?: boolean;
  }): Promise<AdminShiftDTO[]>;
  listTicketCounts(input?: { startIso?: string; endIso?: string }): Promise<
    {
      id: number;
      name: string;
      active: boolean;
      tickets: number;
      paid: number;
      activeTickets: number;
      voids: number;
      transferred: number;
      /** @deprecated alias of transferred */
      transfersIn: number;
      total: number;
      /** @deprecated alias of total */
      revenue: number;
    }[]
  >;
  listTicketsByUser(
    userId: number,
    range?: { startIso?: string; endIso?: string },
  ): Promise<AdminTicketDTO[]>;
  /** Permanently wipes every ticket, paid sale, and open sitting. */
  eraseTickets(input: { confirm: string }): Promise<{
    ok: boolean;
    error?: string;
    ticketLogs?: number;
    orders?: number;
    kdsOrders?: number;
    openTables?: number;
  }>;
  /** Settled sales, with the fiscal identifiers a correction must reference. */
  listFiscalSales?(input?: {
    startIso?: string;
    endIso?: string;
    limit?: number;
  }): Promise<FiscalSaleDTO[]>;
  /**
   * Reverse a settled sale: `CANCEL` withdraws the whole invoice,
   * `CORRECTIVE` strikes the named lines. Requires a manager PIN approval
   * token, and never files the fiscal document itself — see
   * `needsFiling` in the result.
   */
  correctSale?(input: {
    orderId: number;
    kind: 'CANCEL' | 'CORRECTIVE';
    itemIds?: number[];
    reason: string;
    approvedByAdminId?: number;
    approvedByAdminToken?: string;
    /** One per correction form: a repeat answers with the first result. */
    idempotencyKey?: string;
  }): Promise<CorrectSaleResultDTO>;
  /** Close the period since the last Z report: compute, store, print. */
  issueZReport?(input?: {
    confirmEmpty?: boolean;
  }): Promise<
    | { ok: true; report: any; printed: boolean }
    | { ok: false; code: 'Z_EMPTY'; from: string; lastNumber: number }
  >;
  /** The latest Z reports, newest first. */
  listZReports?(): Promise<any[]>;
  /** Print a stored Z report again, marked KOPJE / COPY. */
  reprintZReport?(input: {
    number: number;
  }): Promise<{ ok: boolean; printed?: boolean; error?: string }>;
  /** Print a filed sale's fiscal receipt again (late filings). */
  printFiscalReceipt?(input: {
    orderId: number;
  }): Promise<
    | { ok: true; printed: boolean }
    | { ok: false; error: 'not-found' | 'not-fiscalized' | 'no-receipt' }
  >;
  listNotifications(input?: {
    userId?: number;
    onlyUnread?: boolean;
    limit?: number;
  }): Promise<AdminNotificationDTO[]>;
  markAllNotificationsRead(input?: { userId?: number }): Promise<boolean>;
  getTopSellingToday(): Promise<TopSellingDTO | null>;
  getSalesTrends(input: {
    range: 'daily' | 'weekly' | 'monthly';
  }): Promise<SalesTrendDTO>;
  getSecurityLog(limit?: number): Promise<SecurityLogEntry[]>;
  /** Voids, discounts and corrections, newest first. Kept for good. */
  listBillEvents(input?: BillEventQueryDTO): Promise<BillEventDTO[]>;
  /** Disk, backup and clock warnings about the till (Admin companion). */
  getTillHealth?(): Promise<{
    warnings: Array<{
      kind: string;
      level: 'warn' | 'danger';
      message: string;
    }>;
    savedElsewhereAt: string | null;
    freeBytes: number | null;
  }>;
  /** Remote view status and paired devices (Admin companion only). */
  getRemoteView?(): Promise<RemoteViewStatusDTO>;
  setRemoteViewEnabled?(enabled: boolean): Promise<RemoteViewStatusDTO>;
  /** Pairs *this* device; the result holds its secret and key. */
  pairRemoteView?(input: {
    deviceName: string;
  }): Promise<
    | { ok: true; pairing: import('./remoteView').RemotePairing }
    | { ok: false; error: string }
  >;
  revokeRemoteView?(deviceId: string): Promise<RemoteViewStatusDTO>;
  /** The newest part of the till's log file (Admin companion only). */
  getTillLog?(): Promise<{
    ok: boolean;
    name?: string;
    text?: string;
    error?: string;
  }>;
  /**
   * Aggregated business analytics for the Review tab. Computes KPIs, time-
   * series, top items, hour/weekday breakdowns, and per-waiter performance
   * for the requested period and (optionally) a comparison period.
   */
  getReview(input: ReviewRangeInput): Promise<ReviewDTO>;
}

// Waiter-facing reports (per-user)
export interface MyReportsOverviewDTO {
  revenueTodayNet: number;
  revenueTodayVat: number;
  openOrders: number;
}

/** Voided line items / ticket rows from `reports:listMyVoidedTickets`. */
export interface VoidedTicketReportDTO {
  kind: 'VOIDED_TICKET' | 'VOIDED_ITEMS';
  area: string;
  tableLabel: string;
  createdAt: string;
  note: string;
  userName?: string | null;
  covers?: number | null;
  items: {
    sku?: string;
    name: string;
    qty: number;
    unitPrice: number;
    vatRate?: number;
    note?: string;
    voided?: boolean;
  }[];
  totalItems: number;
  voidedCount: number;
  subtotal: number;
  vat: number;
  total: number;
}

export interface ApiReports {
  getMyOverview(userId: number): Promise<MyReportsOverviewDTO>;
  getMyTopSellingToday(userId: number): Promise<TopSellingDTO | null>;
  getMySalesTrends(input: {
    userId: number;
    range: 'daily' | 'weekly' | 'monthly';
  }): Promise<SalesTrendDTO>;
  listMyActiveTickets(userId: number): Promise<ReportTicketDTO[]>;
  listMyPaidTickets(input: {
    userId: number;
    q?: string;
    limit?: number;
  }): Promise<ReportTicketDTO[]>;
  listMyVoidedTickets(input: {
    userId: number;
    limit?: number;
  }): Promise<VoidedTicketReportDTO[]>;
  /** Print today's paid summary slip for this waiter (receipt printer). */
  printMyDaySummary(userId: number): Promise<{
    ok: boolean;
    error?: string;
  }>;
}

export interface ReportTicketDTO {
  kind: 'ACTIVE' | 'PAID';
  area: string;
  tableLabel: string;
  createdAt: string;
  paidAt?: string | null;
  covers?: number | null;
  note?: string | null;
  userName?: string | null;
  paymentMethod?:
    | 'CASH'
    | 'CARD'
    | 'GIFT_CARD'
    | 'ROOM_CHARGE'
    | 'MIXED'
    | null;
  vatEnabled?: boolean | null;
  serviceChargeEnabled?: boolean | null;
  serviceChargeApplied?: boolean | null;
  serviceChargeMode?: 'PERCENT' | 'AMOUNT' | null;
  serviceChargeValue?: number | null;
  serviceChargeAmount?: number | null;
  discountType?: 'NONE' | 'PERCENT' | 'AMOUNT' | null;
  discountValue?: number | null;
  discountAmount?: number | null;
  discountReason?: string | null;
  /** Present on paid sales that went through fiskalizimi (for guest reprints). */
  fiscalEnabled?: boolean | null;
  fiscalNslf?: string | null;
  fiscalNivf?: string | null;
  fiscalEic?: string | null;
  fiscalLink?: string | null;
  fiscalQrCode?: string | null;
  fiscalTin?: string | null;
  fiscalStatus?: string | null;
  fiscalWarning?: string | null;
  items: {
    sku?: string;
    name: string;
    qty: number;
    unitPrice: number;
    vatRate?: number;
    note?: string;
    voided?: boolean;
  }[];
  subtotal: number;
  vat: number;
  total: number;
}

/** A settled sale as the admin correction screen sees it. */
export interface FiscalSaleDTO {
  orderId: number;
  closedAt: string | null;
  area: string;
  tableLabel: string;
  userName: string;
  total: number;
  /** Already in `total`, like the discount. Older tills do not send them. */
  serviceChargeAmount?: number;
  discountAmount?: number;
  method: string;
  /** PAID, or VOID once a cancellation has been recorded. */
  status: string;
  /** IIC — what a corrective document references. */
  fiscalNslf: string | null;
  /** FIC. */
  fiscalNivf: string | null;
  /** Official CIS / easyPos verification URL when the provider returned one. */
  fiscalLink?: string | null;
  /** Provider QR payload when it is a URL, not an image dump. */
  fiscalQrCode?: string | null;
  /** Seller NIPT — CIS InvoiceCheck requires this next to the IIC. */
  fiscalTin?: string | null;
  /**
   * Taken with fiskalizimi on and not registered yet (offline, queued for
   * sending). Not an "unfiscalized" sale: its invoice is still owed.
   */
  fiscalPending?: boolean;
  /** easyPos docId for the original invoice. */
  docId: string | null;
  items: {
    id: number;
    name: string;
    qty: number;
    unitPrice: number;
    /** Struck off by an earlier corrective. */
    voided: boolean;
  }[];
  corrections: {
    id: number;
    kind: 'CANCEL' | 'CORRECTIVE';
    reason: string;
    amountDelta: number;
    /** Null while the corrective document still has to be filed. */
    filedAt: string | null;
    createdAt: string;
    /** IIC of the cancellation / corrective invoice, once CIS accepted it. */
    correctionNslf?: string | null;
    /** FIC of the cancellation / corrective invoice. */
    correctionNivf?: string | null;
  }[];
}

export type CorrectSaleResultDTO =
  | {
      ok: true;
      correctionId: number;
      kind: 'CANCEL' | 'CORRECTIVE';
      amountDelta: number;
      /** The corrective/cancellation invoice is now queued for an admin to file. */
      needsFiling: boolean;
    }
  | { ok: false; error: string };

export interface AdminTicketDTO {
  id: number;
  area: string;
  tableLabel: string;
  covers: number | null;
  createdAt: string;
  items: {
    name: string;
    qty: number;
    unitPrice: number;
    vatRate?: number;
    note?: string;
    voided?: boolean;
  }[];
  note?: string | null;
  subtotal: number;
  vat: number;
  // Resolved on the main process by inspecting the ticket-log row, the
  // currently open tables map and recent payment receipts.
  // `TRANSFERRED` flags a row whose session was moved to another table
  // (revenue lives on the destination ticket — see
  // `TRANSFERRED_OUT_TAG_PREFIX`); the row is kept for audit purposes
  // but excluded from PAID counts/sums.
  status?: 'PAID' | 'VOIDED' | 'ACTIVE' | 'TRANSFERRED';
  /**
   * Settled order this ticket closed into, when one exists. Carries the
   * fiscal identifiers and the lines a cancellation / corrective needs.
   */
  sale?: FiscalSaleDTO | null;
  /**
   * If the ticket-log row was produced by a table transfer this carries the
   * structured audit info parsed from the `[TRANSFER ...]` note tag. `MOVED`
   * means the table itself moved (and possibly changed owner); `OWNER` means
   * only the owning waiter changed.
   */
  transfer?: {
    kind: 'MOVED' | 'OWNER';
    fromUserId: number | null;
    fromUserName: string | null;
    fromArea: string | null;
    fromLabel: string | null;
    toUserId: number | null;
    toUserName: string | null;
    byUserId: number | null;
    byUserName: string | null;
  } | null;
}

export interface AdminNotificationDTO {
  id: number;
  userId: number;
  userName: string;
  type: 'SECURITY' | 'OTHER';
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface TopSellingDTO {
  name: string;
  qty: number;
  revenue: number;
}

export interface SalesPointDTO {
  label: string; // e.g., 08/12, 2025-W33, 2025-08
  total: number; // revenue without VAT
  orders: number; // number of tickets
}

export interface SalesTrendDTO {
  range: 'daily' | 'weekly' | 'monthly';
  points: SalesPointDTO[];
}

// =====================================================================
// Admin "Business Review" — analytics over arbitrary date ranges with
// optional period-over-period comparison.
// =====================================================================

export type ReviewGranularity = 'day' | 'month' | 'year';

export interface ReviewRangeInput {
  /** Start of the primary period, ISO. */
  currentStartIso: string;
  /** End of the primary period, ISO (inclusive). */
  currentEndIso: string;
  /** Optional comparison period start, ISO. */
  compareStartIso?: string | null;
  /** Optional comparison period end, ISO (inclusive). */
  compareEndIso?: string | null;
  /** Bucket size for the time-series chart. */
  granularity: ReviewGranularity;
}

export interface ReviewSummaryDTO {
  startIso: string;
  endIso: string;
  /** Gross sales total (customer-facing total, VAT included when enabled). */
  revenueGross: number;
  /** Net revenue (gross minus VAT for non-voided lines). */
  revenueNet: number;
  /** VAT extracted from gross sales for non-voided lines. */
  revenueVat: number;
  /** Number of paid receipts (one per Pay tap, including per-seat pays). */
  orders: number;
  /** Number of sold line items on those receipts. */
  items: number;
  /** Covers on the closing payment of each sitting (seat splits counted once). */
  covers: number;
  /** revenueGross / orders, 0 when no orders. */
  avgTicket: number;
  /** items / orders, 0 when no orders. */
  avgItemsPerTicket: number;
  /**
   * Gross revenue / covers. 0 when no covers.
   * Covers count on the closing payment only; revenue includes every receipt
   * in the sitting, so seat splits are not under-counted.
   */
  avgSpendPerCover?: number;
  /** Distinct (area, tableLabel) pairs touched. */
  uniqueTables: number;
  /** Distinct waiter ids that produced at least one row. */
  uniqueWaiters: number;
  /** Number of rows whose entire item list was voided (best-effort). */
  voidedTickets: number;
}

export interface ReviewSeriesPointDTO {
  /** Bucket label, e.g. `04/30`, `2026-05`, `2026`. */
  label: string;
  /** Bucket start, ISO — used to align current vs compare on the same x axis. */
  bucketIso: string;
  /** Gross sales total for this bucket. */
  revenue: number;
  orders: number;
}

export interface ReviewWaiterDTO {
  userId: number;
  name: string;
  role: string;
  active: boolean;
  orders: number;
  items: number;
  /** Gross sales total attributed to this waiter. */
  revenue: number;
  covers: number;
  avgTicket: number;
  /** Total hours across DayShift rows that overlap the period. */
  hoursWorked: number;
  /** revenue / max(hoursWorked, 1). */
  revenuePerHour: number;
}

export interface ReviewTopItemDTO {
  name: string;
  qty: number;
  /** Gross item sales. */
  revenue: number;
}

export interface ReviewHourBucketDTO {
  /** 0..23 (local time of the device). */
  hour: number;
  orders: number;
  /** Gross sales total for this hour. */
  revenue: number;
}

export interface ReviewWeekdayBucketDTO {
  /** 0..6 with 0 = Sunday. */
  dayOfWeek: number;
  orders: number;
  /** Gross sales total for this weekday. */
  revenue: number;
}

export interface ReviewHeatmapCellDTO {
  /** 0..6 with 0 = Sunday. */
  dayOfWeek: number;
  /** 0..23 (local time of the device). */
  hour: number;
  orders: number;
  revenue: number;
}

export interface ReviewMethodBucketDTO {
  method: 'CASH' | 'CARD' | 'MIXED';
  orders: number;
  /** Gross receipt total attributed to this tender. */
  revenue: number;
}

export interface ReviewCategoryBucketDTO {
  /** Empty string = uncategorised line. */
  name: string;
  qty: number;
  /** Sum of qty × unitPrice (VAT-inclusive line price, before bill discount / service). */
  revenue: number;
}

export interface ReviewAreaBucketDTO {
  name: string;
  orders: number;
  revenue: number;
}

export interface ReviewTicketSizeDTO {
  min: number;
  /** Exclusive. Null = last open-ended bucket. */
  max: number | null;
  orders: number;
  revenue: number;
}

export interface ReviewDTO {
  granularity: ReviewGranularity;
  /** When false, VAT is not applied on tickets and review VAT totals are 0. */
  fiscalEnabled?: boolean;
  current: ReviewSummaryDTO;
  /** Present only when a comparison range was requested. */
  compare: ReviewSummaryDTO | null;
  series: {
    current: ReviewSeriesPointDTO[];
    compare: ReviewSeriesPointDTO[] | null;
  };
  topItems: ReviewTopItemDTO[];
  waiters: ReviewWaiterDTO[];
  hourly: ReviewHourBucketDTO[];
  weekday: ReviewWeekdayBucketDTO[];
  /** Paid orders by weekday × hour of day (local time). */
  heatmap: ReviewHeatmapCellDTO[];
  byMethod: ReviewMethodBucketDTO[];
  byCategory: ReviewCategoryBucketDTO[];
  byArea: ReviewAreaBucketDTO[];
  ticketSizes: ReviewTicketSizeDTO[];
}

// Table layout
export type TableLayoutNode =
  | {
      id: number;
      kind?: 'TABLE';
      label: string;
      x: number;
      y: number;
      status: 'FREE' | 'OCCUPIED' | 'RESERVED' | 'SERVED';
    }
  | {
      id: number;
      kind: 'AREA';
      label: string;
      x: number;
      y: number;
      w: number;
      h: number;
    };
export interface ApiLayout {
  // `scope` namespaces the saved layout. Defaults to "pos" (waiter view) so
  // existing callers stay compatible. The reservation panel uses "host" so
  // hosts and waiters maintain independent floor layouts.
  get(
    userId: number,
    area: string,
    scope?: string,
  ): Promise<TableLayoutNode[] | null>;
  save(
    userId: number,
    area: string,
    nodes: TableLayoutNode[],
    scope?: string,
  ): Promise<boolean>;
  getMerges(area: string): Promise<TableMergeGroup[]>;
  /** `base`: the merges the screen started from (see `rebaseMergeEdit`). */
  setMerges(
    area: string,
    groups: TableMergeGroup[],
    base?: TableMergeGroup[],
  ): Promise<TableMergeGroup[]>;
}

export interface ApiCovers {
  save(area: string, label: string, covers: number): Promise<boolean>;
  getLast(area: string, label: string): Promise<number | null>;
}

declare global {
  interface Window {
    api: Api;
  }
}

/**
 * Per-printer pending retry as exposed to the renderer. Mirrors the
 * subset of the `PrintJob` row that's safe to surface in a UI list —
 * no payload contents (those can be huge), no arbitrary timestamps in
 * native form (always ISO strings).
 */
export interface PendingPrintRetryDTO {
  id: number;
  status: 'RETRY' | 'FAILED';
  type: string;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string | null;
  printerProfileId: string | null;
  createdAt: string;
}

export interface ApiPrint {
  /** List the latest 100 RETRY + FAILED rows for a future admin UI. */
  listRetries(): Promise<PendingPrintRetryDTO[]>;
  /** Force-fail a row so it stops retrying. */
  cancelRetry(id: number): Promise<{ ok: boolean; error?: string }>;
  /** Kitchen slips still waiting for, or given up on by, their printer. */
  listStationJobs?(): Promise<StationPrintJobDTO[]>;
  /** Print one of those again now, marked REPRINT. */
  reprintStationJob?(id: number): Promise<{ ok: boolean; error?: string }>;
}

export interface StationPrintJobDTO {
  id: number;
  status: 'RETRY' | 'FAILED';
  attempts: number;
  lastError: string | null;
  printerName: string | null;
  area: string;
  tableLabel: string;
  items: Array<{ name: string; qty: number }>;
  voidSlip: boolean;
  sentAt: string;
  userId: number | null;
}

export interface ApiTickets {
  log(input: {
    userId: number;
    area: string;
    tableLabel: string;
    covers: number | null;
    items: {
      sku?: string;
      name: string;
      qty: number;
      unitPrice: number;
      vatRate?: number;
      note?: string;
    }[];
    note?: string | null;
  }): Promise<boolean>;
  /** Per bill line id: on the kitchen display, or done (`lineKitchenStatus`). */
  lineStatus?(
    area: string,
    tableLabel: string,
  ): Promise<Record<string, 'IN_KITCHEN' | 'DONE'>>;
  getLatestForTable(
    area: string,
    tableLabel: string,
  ): Promise<{
    items: {
      name: string;
      qty: number;
      unitPrice: number;
      vatRate?: number;
      note?: string;
    }[];
    note?: string | null;
    covers?: number | null;
    createdAt: string;
    userId: number;
  } | null>;
  voidItem(input: {
    userId: number;
    area: string;
    tableLabel: string;
    item: {
      sku?: string;
      name: string;
      qty?: number;
      unitPrice: number;
      vatRate?: number;
      note?: string;
    };
    /** Manager approval, when `requireManagerPinForVoid` is on. */
    approvedByAdminId?: number;
    approvedByAdminName?: string;
    /** Proof the manager PIN was actually entered — see `approvalTokens`. */
    approvedByAdminToken?: string;
  }): Promise<boolean>;
  voidTicket(input: {
    userId: number;
    area: string;
    tableLabel: string;
    reason?: string;
    approvedByAdminId?: number;
    approvedByAdminName?: string;
    approvedByAdminToken?: string;
  }): Promise<boolean>;
  getTableTooltip(
    area: string,
    tableLabel: string,
  ): Promise<{
    covers: number | null;
    firstAt: string | null;
    total: number;
  } | null>;
  listPaidTables(input: {
    dateIso: string;
  }): Promise<{ area: string; label: string; paidAt: string }[]>;
  print(
    input: PrintTicketInput,
  ): Promise<boolean | PrintRejection | PrintAnswer>;
  /**
   * The payment screen opened. Lets the host connect to the fiscal provider
   * while the tender is entered. Best-effort; never fails the caller.
   * Answers with Albania's cash cap for the sale (`@shared/cashLimit`);
   * given the planned payment, also whether the till will take it. An
   * older till answers `true`.
   */
  preparePayment(input?: {
    method?: string;
    totalAfter?: number;
    splits?: Array<{ method: string; amount: number }>;
  }): Promise<
    | boolean
    | {
        ok: boolean;
        cashLimit?: import('./cashLimit').CashLimit | null;
        code?: string;
        error?: string;
      }
  >;
}

/**
 * A payment held out of the retry loop because we cannot tell whether the
 * tax service registered its invoice. `idempotencyKey` is the docId to
 * look up in easyPos.
 */
export interface FiscalReviewDTO {
  idempotencyKey: string;
  /**
   * `unknown-outcome`: we never learned whether the invoice was filed.
   * `rejected`: easyPos refused it (validation); certainly not filed.
   * `not-sent`: never sent (fiskalizimi off for that staff member).
   * `correction-required`: it was filed, then the ticket was voided.
   * `deferred`: sale taken offline; host is still transmitting (48h window).
   * `unrecorded`: filed with the tax service, but the till never saved the
   *   sale (it closed mid-payment). A payment of the same amount on that
   *   table reuses it; otherwise it must be cancelled in easyPos.
   */
  kind:
    | 'unknown-outcome'
    | 'rejected'
    | 'not-sent'
    | 'correction-required'
    | 'deferred'
    | 'unrecorded';
  area: string | null;
  tableLabel: string | null;
  total: number | null;
  attempts: number;
  lastError: string | null;
  nslf: string | null;
  nivf: string | null;
  createdAt: string;
  updatedAt: string;
  /** ISO deadline for deferred transmits. */
  deadlineAt?: string | null;
}

/**
 * A print/payment the host refused, with enough detail for the caller to
 * decide whether retrying can ever help.
 *
 * `permanent` exists for the one case retrying makes worse: a fiscal
 * registration whose outcome is unknown. Sending it again could file a
 * second invoice with the tax service, so it belongs on the failed-sync
 * surface for a human, not on the retry loop.
 */
export interface PrintRejection {
  ok: false;
  code?: string;
  error?: string;
  permanent?: boolean;
}

/** What became of a slip the till took on. */
export interface PrintAnswer {
  ok: true;
  /** Missing while a slow printer is still being tried. */
  printed?: boolean;
  /** Not printed yet, but it will be once the printer is back. */
  queued?: boolean;
}

export interface PrintTicketInput {
  area: string;
  tableLabel: string;
  covers?: number | null;
  items: {
    sku?: string;
    name: string;
    qty: number;
    unitPrice: number;
    vatRate?: number;
    note?: string;
    station?: 'KITCHEN' | 'BAR' | 'DESSERT';
    categoryId?: number;
    categoryName?: string;
    courseId?: string | null;
  }[];
  note?: string | null;
  userName?: string;
  // When true, store a receipt snapshot for history but don't actually print.
  recordOnly?: boolean;
  // Optional metadata used for reporting/attribution (e.g., payment receipts).
  meta?: any;
  /**
   * Stable key for this print/payment intent. Generated before the first
   * attempt so a lost response can be retried without a second kitchen chit
   * or a second payment audit row.
   */
  idempotencyKey?: string;
}

export interface NotificationDTO {
  id: number;
  type: 'SECURITY' | 'OTHER';
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface ApiNotifications {
  list(userId: number, onlyUnread?: boolean): Promise<NotificationDTO[]>;
  markAllRead(userId: number): Promise<boolean>;
}

export type FloorTableSnapshot = {
  area: string;
  label: string;
  openedAt: string | null;
  userId: number | null;
  covers: number | null;
  total: number;
  /** Occupancy polls leave this empty; bills come from getLatestForTable. */
  items?: {
    name: string;
    qty: number;
    unitPrice: number;
    vatRate?: number;
    note?: string;
    voided?: boolean;
  }[];
  note: string | null;
  /** Last order sent at this sitting (`@shared/tableState`). */
  lastActionAt?: string | null;
  /** Bill printed this sitting, latest. */
  billPrintedAt?: string | null;
  /** What was sent: none on a kitchen display, cooking, or all done. */
  kitchen?: 'none' | 'cooking' | 'served';
  /** Live lines on the bill (the floor poll ships no lines). */
  hasItems?: boolean;
};

/** `GET /admin/remote-view` (`services/remoteView.ts`). */
export type RemoteViewStatusDTO = {
  configured: boolean;
  licensed: boolean;
  enabled: boolean;
  online: boolean;
  lastPushAt: string | null;
  lastError: string | null;
  venueId: string | null;
  devices: Array<{
    id: string;
    name: string;
    pairedAt: string;
    pairedBy: string | null;
  }>;
};

export type FloorSnapshot = {
  tables: FloorTableSnapshot[];
  /** Tables paid in the last hour and not seated again: "to clear". */
  recentlyPaid?: Array<{ area: string; label: string; paidAt: string }>;
};

export interface ApiTables {
  setOpen(
    area: string,
    label: string,
    open: boolean,
    /**
     * How long ago the waiter tapped, in milliseconds, measured on the phone.
     * The till subtracts this from its own clock.
     */
    intentAgeMs?: number,
  ): Promise<
    | boolean
    /** Refused: the table still has unpaid items (`tableClose.ts`). */
    | { ok: false; code: string; error: string; permanent: true }
  >;
  listOpen(): Promise<{ area: string; label: string }[]>;
  /**
   * Occupied tables for one area (or every area) in a single round-trip:
   * owner, covers, running total, and opened-at. Ticket lines stay off this
   * payload — phones hydrate the tapped table from getLatestForTable.
   */
  getFloorSnapshot(area?: string): Promise<FloorSnapshot>;
  transfer(input: TransferTableInput): Promise<TransferTableResult>;
}

export const TransferTableInputSchema = z.object({
  fromArea: z.string().min(1),
  fromLabel: z.string().min(1),
  toArea: z.string().min(1).optional().nullable(),
  toLabel: z.string().min(1).optional().nullable(),
  toUserId: z.number().int().positive().optional().nullable(),
  actorUserId: z.number().int().positive(),
  idempotencyKey: z.string().min(8).max(200).optional().nullable(),
});
export type TransferTableInput = z.infer<typeof TransferTableInputSchema>;
export type TransferTableResult = { ok: true } | { ok: false; error: string };

export interface UpdateStatusDTO {
  hasUpdate: boolean;
  updateInfo: {
    version: string;
    releaseDate: string | null;
    releaseNotes: string;
  } | null;
  downloaded: boolean;
  checking: boolean;
  downloading?: boolean;
  downloadPercent?: number | null;
  currentVersion?: string;
}

export interface ApiUpdater {
  getUpdateStatus(): Promise<UpdateStatusDTO>;
  checkForUpdates(): Promise<{
    success?: boolean;
    error?: string;
    hasUpdate?: boolean;
    downloaded?: boolean;
    currentVersion?: string;
  }>;
  checkDownloadAndPrepare?(): Promise<{
    success?: boolean;
    error?: string;
    hasUpdate?: boolean;
    downloaded?: boolean;
    currentVersion?: string;
  }>;
  downloadUpdate(): Promise<{ success?: boolean; error?: string }>;
  installUpdate(): Promise<{ success?: boolean; error?: string }>;
  /** Cancel a pending automatic install (kiosk countdown). KDS only. */
  deferInstall?(): Promise<{ success?: boolean; error?: string }>;
}

/** Admin companion: drive POS + KDS updates over LAN. */
export interface ApiHostUpdates {
  getStatus(): Promise<UpdateStatusDTO & { app?: string }>;
  check(): Promise<{ success?: boolean; error?: string }>;
  download(): Promise<{ success?: boolean; error?: string }>;
  install(): Promise<{ success?: boolean; error?: string }>;
}
