import { ValidatorCogCommune } from '@/shared/validators/cog.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, Validate } from 'class-validator';

export class CreateBaseLocaleDTO {
  @IsNotEmpty()
  @ApiProperty({ required: true, nullable: false })
  nom: string;

  @ApiProperty({ required: true, nullable: false })
  @Validate(ValidatorCogCommune, ['commune'])
  commune: string;

  @ApiProperty({ default: false })
  @IsOptional()
  otherBalPublishedIgnored?: boolean;
}
