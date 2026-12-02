import {
  CollectionGatewayAdapter,
  connector,
} from './signed-collection-gateway';
import { Injectable, NotFoundException } from '@nestjs/common';

import { PaymentProviderAdapter } from './payment-provider.adapter';

@Injectable()
export class PaymentProviderRegistry {
  private readonly adapters = new Map<string, PaymentProviderAdapter>();

  register(adapter: PaymentProviderAdapter) {
    this.adapters.set(adapter.providerCode.trim().toUpperCase(), adapter);
  }

  require(providerCode: string) {
    const adapter = this.adapters.get(providerCode.trim().toUpperCase());

    if (!adapter) {
      const code = providerCode.trim().toUpperCase(),
        configured = connector(code);
      if (configured)
        return new CollectionGatewayAdapter(
          code,
          configured.company,
          configured.secret,
        );
      throw new NotFoundException('Payment provider is not configured.');
    }

    return adapter;
  }
}
