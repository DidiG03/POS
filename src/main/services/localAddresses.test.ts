import { afterEach, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import { localAddresses } from './localAddresses';

const nic = (address: string) =>
  [{ address }] as unknown as os.NetworkInterfaceInfo[];

describe('localAddresses', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists every address of this computer', () => {
    vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      lo0: nic('127.0.0.1'),
      en0: nic('192.168.1.20'),
      utun: undefined,
    });
    expect(localAddresses(10_000)).toEqual(['127.0.0.1', '192.168.1.20']);
  });

  it('asks the system once per burst, then notices a new network', () => {
    const ask = vi
      .spyOn(os, 'networkInterfaces')
      .mockReturnValue({ en0: nic('192.168.1.20') });
    expect(localAddresses(20_000)).toEqual(['192.168.1.20']);
    ask.mockReturnValue({ en0: nic('10.0.0.7') });
    expect(localAddresses(21_000)).toEqual(['192.168.1.20']);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(localAddresses(22_000)).toEqual(['10.0.0.7']);
  });

  it('does not remember a failed lookup', () => {
    const ask = vi.spyOn(os, 'networkInterfaces').mockImplementation(() => {
      throw new Error('no permission');
    });
    expect(localAddresses(30_000)).toEqual([]);
    ask.mockReturnValue({ en0: nic('10.0.0.8') });
    expect(localAddresses(30_001)).toEqual(['10.0.0.8']);
  });
});
