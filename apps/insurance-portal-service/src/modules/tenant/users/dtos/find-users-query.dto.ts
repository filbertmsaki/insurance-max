import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { TableQueryDto } from '@insurance-max/portal-shared/dto/table-query.dto';
import { UserStatus, UserType } from '../entities/user.entity';

export class FindUsersQueryDto extends TableQueryDto {
  @ApiPropertyOptional({ enum: ['summary'] })
  @IsOptional()
  @IsIn(['summary'])
  view?: 'summary';

  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiPropertyOptional({ enum: UserType })
  @IsOptional()
  @IsEnum(UserType)
  user_type?: UserType;
}
