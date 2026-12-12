import type { Schema } from '@go-track/contracts';
import {
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  Res,
  Body,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ClientIp, CurrentUser, type Principal, Public } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { Problem } from '../common/problem.js';
import { WhatsAppService } from './whatsapp.service.js';

@Controller()
export class WhatsAppController {
  constructor(@Inject(WhatsAppService) private readonly whatsapp: WhatsAppService) {}

  @Get('me/whatsapp')
  @Operation('getWhatsAppLink')
  status(@CurrentUser() user: Principal): Promise<Schema<'WhatsAppLink'>> {
    return this.whatsapp.status(user);
  }

  @Post('me/whatsapp/link')
  @Operation('startWhatsAppLink')
  startLink(@CurrentUser() user: Principal): Promise<Schema<'WhatsAppLinkCode'>> {
    return this.whatsapp.startLink(user);
  }

  @Delete('me/whatsapp')
  @HttpCode(204)
  @Operation('deleteWhatsAppLink')
  async unlink(@CurrentUser() user: Principal, @ClientIp() ip: string): Promise<void> {
    await this.whatsapp.unlink(user, ip);
  }

  @Get('whatsapp/webhook')
  @Public()
  @Operation('verifyWhatsAppWebhook')
  verify(
    @Query() query: Record<string, string | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): string {
    const challenge = this.whatsapp.verify(
      query['hub.mode'],
      query['hub.verify_token'],
      query['hub.challenge'],
    );
    if (!challenge)
      throw Problem.forbidden('invalid_verify_token', 'Token de verificación inválido');
    void reply.type('text/plain');
    return challenge;
  }

  @Post('whatsapp/webhook')
  @Public()
  @HttpCode(200)
  @Operation('receiveWhatsAppWebhook')
  async receive(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() body: unknown,
  ): Promise<Schema<'WebhookAck'>> {
    if (!this.whatsapp.validSignature(req.rawBody, signature)) {
      throw Problem.unauthorized('Firma del webhook inválida', 'invalid_signature');
    }
    await this.whatsapp.receive(body);
    return { received: true };
  }
}
