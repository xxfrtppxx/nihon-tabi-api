import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  // JSON only: another site can post a form to this API, but not JSON.
  app.useBodyParser('json');
  // Number of reverse proxies in front of the API, so rate limits see the
  // real client IP. Too high lets clients fake their IP.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 0));
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  app.use(cookieParser());
  app.enableCors({
    origin: process.env.WEB_ORIGIN ?? 'http://localhost:3001',
    credentials: true,
  });
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}
bootstrap();
