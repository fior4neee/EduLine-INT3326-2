import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailSender } from '../../common/mail/email-sender';
import { NotificationFanoutService } from './notification-fanout.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationFanoutService,
    {
      provide: EmailSender,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        EmailSender.fromEnv({
          SMTP_HOST: config.get('SMTP_HOST'),
          SMTP_PORT: String(config.get('SMTP_PORT')),
          SMTP_SECURE: String(config.get('SMTP_SECURE')),
          SMTP_USER: config.get('SMTP_USER'),
          SMTP_PASSWORD: config.get('SMTP_PASSWORD'),
          MAIL_FROM: config.get('MAIL_FROM'),
        }),
    },
  ],
  exports: [NotificationsService, NotificationFanoutService],
})
export class NotificationsModule {}
