import { Modal } from '../../../components/ui/Modal';

import type { TFunction } from 'i18next';

export type WeightModalProps = {
  weightModal: {
    sku: string;
    name: string;
    unitPrice: number;
    vatRate: number;
  } | null;
  setWeightModal: React.Dispatch<
    React.SetStateAction<{
      sku: string;
      name: string;
      unitPrice: number;
      vatRate: number;
    } | null>
  >;
  setWeightInput: React.Dispatch<React.SetStateAction<string>>;
  setWeightUnit: React.Dispatch<React.SetStateAction<'kg' | 'g'>>;
  t: TFunction<'translation', undefined>;
  weightInput: string;
  weightUnit: 'kg' | 'g';
  addItem: (input: {
    sku: string;
    name: string;
    unitPrice: number;
    vatRate?: number | undefined;
    qty?: number | undefined;
    station?: 'KITCHEN' | 'BAR' | 'DESSERT' | undefined;
    categoryId?: number | undefined;
    categoryName?: string | undefined;
    courseId?: string | null | undefined;
    seatId?: string | null | undefined;
  }) => void;
  addMode: 'default' | 'course' | 'seat';
  activeCourseId: string | null;
  activeSeatId: string | null;
};

export function WeightModal({
  weightModal,
  setWeightModal,
  setWeightInput,
  setWeightUnit,
  t,
  weightInput,
  weightUnit,
  addItem,
  addMode,
  activeCourseId,
  activeSeatId,
}: WeightModalProps) {
  return (
    <Modal
      open={Boolean(weightModal)}
      onClose={() => {
        setWeightModal(null);
        setWeightInput('');
        setWeightUnit('kg');
      }}
      title={t('order.weightTitle')}
      description={weightModal?.name}
      size="sm"
      footer={
        <>
          <button
            type="button"
            className="pos-ticket-tool"
            onClick={() => {
              setWeightModal(null);
              setWeightInput('');
              setWeightUnit('kg');
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="pos-ticket-pay !w-auto flex-1"
            onClick={() => {
              if (!weightModal) return;
              const amount = Number(weightInput.trim());
              if (!Number.isFinite(amount) || amount <= 0) return;
              const qty = weightUnit === 'g' ? amount / 1000 : amount;
              if (!Number.isFinite(qty) || qty <= 0) return;
              addItem({
                sku: weightModal.sku,
                name: weightModal.name,
                unitPrice: weightModal.unitPrice,
                vatRate: weightModal.vatRate,
                qty,
                station: (weightModal as any).station,
                categoryId: (weightModal as any).categoryId,
                categoryName: (weightModal as any).categoryName,
                courseId:
                  addMode === 'course' && (weightModal as any).station !== 'BAR'
                    ? activeCourseId
                    : null,
                seatId: addMode === 'seat' ? activeSeatId : null,
              } as any);
              setWeightModal(null);
              setWeightInput('');
              setWeightUnit('kg');
            }}
          >
            {t('order.confirm')}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-3 gap-2">
        {[...'123456789'].map((d) => (
          <button
            key={d}
            type="button"
            className="pos-keypad-key"
            onClick={() => setWeightInput((v) => v + d)}
          >
            {d}
          </button>
        ))}
        <button
          type="button"
          className="pos-keypad-key"
          onClick={() => setWeightInput((v) => v + '0')}
        >
          0
        </button>
        <button
          type="button"
          className="pos-keypad-key"
          onClick={() => setWeightInput((v) => (v.includes('.') ? v : v + '.'))}
        >
          .
        </button>
        <button
          type="button"
          className="pos-keypad-key"
          onClick={() => setWeightInput('')}
        >
          {t('order.clear')}
        </button>
      </div>
      <div className="pos-segmented mb-3 w-full">
        <button
          type="button"
          className={`pos-segment flex-1 ${
            weightUnit === 'kg' ? 'pos-segment--active' : ''
          }`}
          onClick={() => setWeightUnit('kg')}
        >
          kg
        </button>
        <button
          type="button"
          className={`pos-segment flex-1 ${
            weightUnit === 'g' ? 'pos-segment--active' : ''
          }`}
          onClick={() => setWeightUnit('g')}
        >
          g
        </button>
      </div>
      <input
        className="pos-input text-center text-lg font-semibold tabular-nums"
        placeholder={t('order.weightPlaceholder')}
        // The keypad above is the way to enter it; "none" stops a phone
        // from opening its own number pad on top of it. A real keyboard
        // (till, desktop) still types here.
        inputMode="none"
        value={weightInput ? `${weightInput} ${weightUnit}` : ''}
        onChange={(e) => {
          // A comma is the decimal key on Albanian keyboards. Stripping it
          // turned "0,35" kg into 35 kg.
          const digits = e.target.value
            .replace(/,/g, '.')
            .replace(/[^0-9.]/g, '')
            .replace(/(\..*)\./g, '$1');
          setWeightInput(digits);
        }}
      />
    </Modal>
  );
}
