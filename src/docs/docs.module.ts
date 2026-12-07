import { Module } from "@nestjs/common";
import { IntegrationGuideController } from "./integration-guide.controller";

@Module({ controllers: [IntegrationGuideController] })
export class DocsModule {}
