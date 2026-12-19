// The one shape this loop needs from the runtime's turn, kept here so the loop can be
// Measured without starting the whole server.
export interface ReplyDelivery {
  delivered: boolean;
  presentation: 'none' | 'original';
}
