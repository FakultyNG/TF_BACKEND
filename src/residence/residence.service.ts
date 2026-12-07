import { HttpStatus, Injectable } from "@nestjs/common";
import { ApiException } from "../common/errors/api.exception";
import { PrismaService } from "../prisma/prisma.service";
import { UpsertResidenceDto } from "./dto/upsert-residence.dto";

@Injectable()
export class ResidenceService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string) {
    const residence = await this.prisma.residence.findUnique({ where: { userId } });
    return residence ? this.toResponse(residence) : { exists: false, residence: null };
  }

  async upsert(userId: string, dto: UpsertResidenceDto) {
    const data = this.clean(dto);
    const residence = await this.prisma.residence.upsert({
      where: { userId },
      create: { userId, ...data, isDefault: true },
      update: { ...data, isDefault: true }
    });
    return { exists: true, residence: this.toResponse(residence) };
  }

  async remove(userId: string) {
    const existing = await this.prisma.residence.findUnique({ where: { userId } });
    if (!existing) throw new ApiException("Residence not found", "RESIDENCE_NOT_FOUND", HttpStatus.NOT_FOUND);
    await this.prisma.residence.delete({ where: { userId } });
    return { deleted: true };
  }

  private clean(dto: UpsertResidenceDto) {
    return {
      addressLine: dto.addressLine.trim(),
      postalCode: dto.postalCode.trim(),
      city: dto.city.trim(),
      state: dto.state.trim(),
      landmark: dto.landmark.trim(),
      country: dto.country.trim()
    };
  }

  private toResponse(residence: { id: string; userId: string; addressLine: string; postalCode: string; city: string; state: string; landmark: string; country: string; isDefault: boolean; createdAt: Date; updatedAt: Date }) {
    return residence;
  }
}
