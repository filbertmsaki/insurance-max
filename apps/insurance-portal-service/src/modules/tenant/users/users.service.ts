import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, MoreThan, Repository } from 'typeorm';

import { paginateQueryBuilder } from '@insurance-max/portal-shared/utils/paginate-query.util';
import {
  comparePasswords,
  hashPassword,
} from '@insurance-max/portal-shared/utils/hash.util';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { CompaniesService } from '../../platform/companies/companies.service';
import { CompanyUser } from '../../platform/companies/entities/company-user.entity';
import { CompanyUserRole } from '../../platform/companies/entities/company-user-role.entity';
import { Branch } from '../branches/entities/branch.entity';
import { BranchUser } from '../branches/entities/branch-user.entity';
import { Department } from '../departments/entities/department.entity';
import { DepartmentUser } from '../departments/entities/department-user.entity';
import { CreateUserDto } from './dtos/create-user.dto';
import { UpdateUserDto } from './dtos/update-user.dto';
import { UpdateUserDataScopeDto } from './dtos/update-user-data-scope.dto';
import { UserProfileDto } from './dtos/user-profile-dto';
import { UserAdminDetailDto } from './dtos/user-admin-detail.dto';
import { FindUsersQueryDto } from './dtos/find-users-query.dto';
import { User, UserType } from './entities/user.entity';
import { UserAccessService } from './user-access.service';
import { Permission } from '../../platform/permissions/entities/permission.entity';
import { SELECT_INSURANCE_CHANNEL_PERMISSION } from '../quotations/authorization/insurance-channel-permission';
import { QuotationPolicyDataScope } from '../../shared/authorization/quotation-policy-data-scope.enum';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly companiesService: CompaniesService,
    private readonly dataSource: DataSource,
    private readonly userAccessService: UserAccessService,
  ) {}

  private async findOrFail(id: string): Promise<User> {
    const user = await this.userRepository.findOne({
      where: { id },
      relations: { roles: { permissions: true }, permissions: true },
    });
    if (!user) throw new NotFoundException(`User with ID ${id} not found`);
    return user;
  }

  async createForCompany(
    companyId: string,
    createUserDto: CreateUserDto,
    /** Absent for self-registration, which never carries access sections. */
    actor?: AuthenticatedUser,
  ): Promise<UserProfileDto | { message: string; user: UserProfileDto }> {
    const {
      password,
      branch_ids,
      active_branch_id,
      department_ids,
      active_department_id,
      role_ids,
      officer_title,
      permission_grants,
      excluded_permission_ids,
      quotation_policy_data_scope,
      insurance_channel_access,
      ...userData
    } = createUserDto;

    if (!branch_ids.includes(active_branch_id)) {
      throw new BadRequestException(
        'active_branch_id must be one of branch_ids',
      );
    }
    if (
      active_department_id &&
      !(department_ids ?? []).includes(active_department_id)
    ) {
      throw new BadRequestException(
        'active_department_id must be one of department_ids',
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const branchRepository = manager.getRepository(Branch);
      const branchUserRepository = manager.getRepository(BranchUser);
      const departmentRepository = manager.getRepository(Department);
      const departmentUserRepository = manager.getRepository(DepartmentUser);

      const branches = await branchRepository.find({
        where: { id: In(branch_ids), company_id: companyId, status: 'active' },
      });
      if (branches.length !== branch_ids.length) {
        throw new NotFoundException(
          'One or more branches were not found or are not active',
        );
      }

      let departments: Department[] = [];
      if (department_ids?.length) {
        departments = await departmentRepository.find({
          where: {
            id: In(department_ids),
            company_id: companyId,
            status: 'active',
          },
        });
        if (departments.length !== department_ids.length) {
          throw new NotFoundException(
            'One or more departments were not found or are not active',
          );
        }
      }

      const existingByEmail = await userRepository.findOne({
        where: { email: userData.email },
      });
      const existingByPhone = await userRepository.findOne({
        where: { phone: userData.phone },
      });

      if (
        existingByEmail &&
        existingByPhone &&
        existingByEmail.id !== existingByPhone.id
      ) {
        throw new ConflictException(
          'Email and phone belong to different existing users',
        );
      }

      const existingUser = existingByEmail ?? existingByPhone;

      let userId: string;

      if (existingUser) {
        if (existingByEmail && existingByEmail.phone !== userData.phone) {
          throw new ConflictException(
            'This email already exists with a different phone number',
          );
        }
        if (existingByPhone && existingByPhone.email !== userData.email) {
          throw new ConflictException(
            'This phone number already exists with a different email',
          );
        }

        const currentMembership = await this.companiesService
          .findCompanyUserContext(companyId, existingUser.id)
          .catch(() => null);

        if (currentMembership) {
          throw new ConflictException('User already belongs to this company');
        }

        existingUser.officer_title =
          officer_title || existingUser.officer_title;
        await userRepository.save(existingUser);
        userId = existingUser.id;
      } else {
        const hashedPassword = await hashPassword(password);
        const user = userRepository.create({
          ...userData,
          password: hashedPassword,
          status: userData.status ?? 'active',
          // Tenant admins only create company users; platform, portal and
          // agent types are assigned by their own flows.
          user_type: UserType.COMPANY_USER,
          officer_title: officer_title || 'Underwriter',
          is_email_verified: true,
        });
        const savedUser = await userRepository.save(user);
        userId = savedUser.id;
      }

      const membership = await this.companiesService.addUserToCompany(
        userId,
        companyId,
        { roleIds: role_ids },
        manager,
      );

      for (const branch of branches) {
        await this.companiesService.assignCompanyUserToBranch(
          companyId,
          membership.membershipId,
          branch.id,
          branch.id === active_branch_id,
          manager,
        );
      }

      for (const department of departments) {
        const isActive = department.id === active_department_id;
        await departmentUserRepository.save(
          departmentUserRepository.create({
            company_id: companyId,
            department_id: department.id,
            company_user_id: membership.membershipId,
            is_primary: isActive,
            is_active_department: isActive,
            assigned_by: null,
            activated_at: isActive ? new Date() : null,
            activated_by: null,
          }),
        );
      }

      // Roles and organisation are already applied above; the remaining
      // sections share the access service so its checks and audit apply.
      if (actor) {
        const createdMembership = await manager
          .getRepository(CompanyUser)
          .findOneOrFail({ where: { id: membership.membershipId } });
        await this.userAccessService.applyAccess(
          manager,
          companyId,
          createdMembership,
          {
            permission_grants,
            excluded_permission_ids,
            quotation_policy_data_scope,
            insurance_channel_access,
          },
          actor,
          'user.access.initialized',
        );
      }

      const result = existingUser
        ? {
            message: 'Existing user added to company successfully',
            user: await this.findProfileInCompanyWithManager(
              userId,
              companyId,
              manager,
            ),
          }
        : await this.findProfileInCompanyWithManager(
            userId,
            companyId,
            manager,
          );

      return result;
    });
  }

  async createStandaloneUser(params: {
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    password: string;
    user_type?: string;
    officer_title?: string;
  }): Promise<User> {
    const existingByEmail = await this.userRepository.findOne({
      where: { email: params.email },
    });
    const existingByPhone = await this.userRepository.findOne({
      where: { phone: params.phone },
    });

    if (existingByEmail || existingByPhone) {
      throw new ConflictException(
        existingByEmail?.email === params.email
          ? 'Email already exists'
          : 'Phone number already exists',
      );
    }

    const hashedPassword = await hashPassword(params.password);
    const user = this.userRepository.create({
      first_name: params.first_name,
      last_name: params.last_name,
      email: params.email,
      phone: params.phone,
      password: hashedPassword,
      status: 'active',
      user_type: params.user_type ?? 'CUSTOMER',
      officer_title: params.officer_title ?? 'Customer',
      is_email_verified: true,
    });

    return this.userRepository.save(user);
  }

  private async findProfileInCompanyWithManager(
    id: string,
    companyId: string,
    manager: EntityManager,
  ): Promise<UserProfileDto> {
    const userRepository = manager.getRepository(User);
    const user = await userRepository.findOne({
      where: { id },
      relations: { roles: { permissions: true }, permissions: true },
    });
    if (!user) throw new NotFoundException(`User with ID ${id} not found`);

    const companyContext = await this.companiesService.getMembershipContext(
      id,
      companyId,
      manager,
    );

    return new UserProfileDto({
      id: user.id,
      user_no: companyContext.userNo,
      first_name: user.first_name,
      last_name: user.last_name,
      phone: user.phone,
      email: user.email,
      status: user.status,
      user_type: user.user_type,
      officer_title: user.officer_title,
      is_email_verified: user.is_email_verified,
      is_two_factor_enabled: user.is_two_factor_enabled,
      last_login_at: user.last_login_at,
      last_login_ip: user.last_login_ip,
      created_at: user.created_at,
      updated_at: user.updated_at,
      roles: companyContext.roles,
      permissions: companyContext.permissions,
      quotation_policy_data_scope: companyContext.quotationPolicyDataScope,
      current_company: {
        id: companyContext.companyId,
        name: companyContext.companyName,
        slug: companyContext.companySlug,
      },
    });
  }

  async findByEmailForAuth(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email },
      select: {
        id: true,
        email: true,
        password: true,
        status: true,
        user_type: true,
        first_name: true,
        last_name: true,
        phone: true,
        last_login_at: true,
        last_login_ip: true,
        is_email_verified: true,
        is_two_factor_enabled: true,
        failed_login_attempts: true,
        locked_until: true,
        authorization_version: true,
      },
      relations: { roles: { permissions: true }, permissions: true },
    });
  }

  async findByEmailWithRelations(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email },
      relations: { roles: { permissions: true }, permissions: true },
    });
  }

  async findAll(): Promise<User[]> {
    return this.userRepository.find({
      relations: { roles: true, permissions: true },
    });
  }

  /**
   * Server-side table for the tenant Users page. Company + active-membership
   * scope is applied before search/filters/sort/paging so records and count
   * share the same WHERE clause.
   */
  async findAllPaginatedInCompany(companyId: string, query: FindUsersQueryDto) {
    const qb = this.dataSource
      .getRepository(CompanyUser)
      .createQueryBuilder('membership')
      .innerJoinAndSelect('membership.user', 'user')
      .where('membership.company_id = :companyId', { companyId })
      .andWhere('membership.status = :membershipStatus', {
        membershipStatus: 'active',
      });

    if (query.view === 'summary') {
      qb.select([
        'membership.id',
        'membership.user_no',
        'user.id',
        'user.first_name',
        'user.last_name',
        'user.email',
        'user.phone',
        'user.status',
        'user.created_at',
      ]);
    } else {
      qb.leftJoinAndSelect('membership.role_assignments', 'roleAssignments')
        .leftJoinAndSelect('roleAssignments.role', 'roles')
        .leftJoinAndSelect('roles.permissions', 'rolePermissions')
        .leftJoinAndSelect(
          'membership.permission_assignments',
          'permissionAssignments',
        )
        .leftJoinAndSelect('permissionAssignments.permission', 'permissions')
        .leftJoinAndSelect('membership.permission_exclusions', 'exclusions');
    }

    if (query.status) {
      qb.andWhere('user.status = :userStatus', { userStatus: query.status });
    }
    if (query.user_type) {
      qb.andWhere('user.user_type = :userType', { userType: query.user_type });
    }

    const result = await paginateQueryBuilder(qb, query, {
      sortable: {
        user: 'user.first_name',
        first_name: 'user.first_name',
        last_name: 'user.last_name',
        email: 'user.email',
        user_no: 'membership.user_no',
        status: 'user.status',
        created_at: 'user.created_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'user.first_name',
        'user.last_name',
        'user.email',
        'user.phone',
        'membership.user_no',
      ],
      tieBreaker: 'membership.id',
    });

    return {
      data: result.data.map((membership) =>
        query.view === 'summary'
          ? this.mapUserListRow(membership)
          : this.mapMembershipUser(membership),
      ),
      pagination: result.pagination,
    };
  }

  private mapUserListRow(membership: CompanyUser) {
    const { user } = membership;
    return {
      id: user.id,
      user_no: membership.user_no,
      first_name: user.first_name,
      last_name: user.last_name,
      phone: user.phone,
      email: user.email,
      status: user.status,
      created_at: user.created_at,
    };
  }

  private mapMembershipUser(membership: CompanyUser) {
    const { user } = membership;
    const permissions = new Set<string>();
    membership.permission_assignments?.forEach((assignment) => {
      if (assignment.permission?.name)
        permissions.add(assignment.permission.name);
    });
    const excluded = new Set(
      membership.permission_exclusions?.map((item) => item.permission_id),
    );
    membership.role_assignments?.forEach((assignment) => {
      assignment.role?.permissions?.forEach((permission) => {
        if (permission?.name && !excluded.has(permission.id)) {
          permissions.add(permission.name);
        }
      });
    });
    return {
      ...this.mapUserListRow(membership),
      user_type: user.user_type,
      officer_title: user.officer_title,
      is_email_verified: user.is_email_verified,
      is_two_factor_enabled: user.is_two_factor_enabled,
      last_login_at: user.last_login_at,
      last_login_ip: user.last_login_ip,
      updated_at: user.updated_at,
      roles:
        membership.role_assignments?.map(
          (assignment) => assignment.role?.name,
        ) ?? [],
      permissions: Array.from(permissions),
      quotation_policy_data_scope: membership.quotation_policy_data_scope,
    };
  }

  async findByIdWithRelations(id: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { id },
      relations: { roles: { permissions: true }, permissions: true },
    });
  }

  async findById(id: string): Promise<User> {
    return this.findOrFail(id);
  }

  async findByIdFor2FA(userId: string): Promise<User> {
    const user = await this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.roles', 'role')
      .leftJoinAndSelect('role.permissions', 'rolePermission')
      .leftJoinAndSelect('user.permissions', 'permission')
      .addSelect('user.two_factor_secret')
      .addSelect('user.two_factor_backup_codes')
      .where('user.id = :userId', { userId })
      .getOne();

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email },
      relations: { roles: { permissions: true }, permissions: true },
    });
  }

  async findByPhone(phone: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { phone },
      relations: { roles: { permissions: true }, permissions: true },
    });
  }

  async findMyProfileById(
    id: string,
    companyId?: string,
  ): Promise<UserProfileDto> {
    const user = await this.findOrFail(id);

    if (!companyId) {
      const permissions = new Set<string>();
      user.permissions?.forEach((permission) => {
        if (permission?.name) permissions.add(permission.name);
      });
      user.roles?.forEach((role) => {
        role.permissions?.forEach((permission) => {
          if (permission?.name) permissions.add(permission.name);
        });
      });

      return new UserProfileDto({
        id: user.id,
        user_no: null,
        first_name: user.first_name,
        last_name: user.last_name,
        phone: user.phone,
        email: user.email,
        status: user.status,
        user_type: user.user_type,
        officer_title: user.officer_title,
        is_email_verified: user.is_email_verified,
        is_two_factor_enabled: user.is_two_factor_enabled,
        last_login_at: user.last_login_at,
        last_login_ip: user.last_login_ip,
        created_at: user.created_at,
        updated_at: user.updated_at,
        roles: user.roles?.map((role) => role.name) ?? [],
        permissions: Array.from(permissions),
        companies: [],
      });
    }

    const currentCompany = await this.companiesService.findCompanyUserContext(
      companyId,
      id,
    );
    const companies = await this.companiesService.listUserCompanies(id);

    return new UserProfileDto({
      id: user.id,
      user_no: currentCompany.userNo,
      first_name: user.first_name,
      last_name: user.last_name,
      phone: user.phone,
      email: user.email,
      status: user.status,
      user_type: user.user_type,
      officer_title: user.officer_title,
      is_email_verified: user.is_email_verified,
      is_two_factor_enabled: user.is_two_factor_enabled,
      last_login_at: user.last_login_at,
      last_login_ip: user.last_login_ip,
      created_at: user.created_at,
      updated_at: user.updated_at,
      roles: currentCompany.roles,
      permissions: currentCompany.permissions,
      quotation_policy_data_scope: currentCompany.quotationPolicyDataScope,
      current_company: {
        id: currentCompany.companyId,
        name: currentCompany.companyName,
        slug: currentCompany.companySlug,
      },
      companies,
    });
  }

  async findProfileInCompany(
    id: string,
    companyId: string,
  ): Promise<UserProfileDto> {
    const user = await this.findOrFail(id);
    const companyContext = await this.companiesService.findCompanyUserContext(
      companyId,
      id,
    );

    return new UserProfileDto({
      id: user.id,
      user_no: companyContext.userNo,
      first_name: user.first_name,
      last_name: user.last_name,
      phone: user.phone,
      email: user.email,
      status: user.status,
      user_type: user.user_type,
      officer_title: user.officer_title,
      is_email_verified: user.is_email_verified,
      is_two_factor_enabled: user.is_two_factor_enabled,
      last_login_at: user.last_login_at,
      last_login_ip: user.last_login_ip,
      created_at: user.created_at,
      updated_at: user.updated_at,
      roles: companyContext.roles,
      permissions: companyContext.permissions,
      quotation_policy_data_scope: companyContext.quotationPolicyDataScope,
      current_company: {
        id: companyContext.companyId,
        name: companyContext.companyName,
        slug: companyContext.companySlug,
      },
    });
  }

  async findAdminDetailInCompany(
    id: string,
    companyId: string,
  ): Promise<UserAdminDetailDto> {
    const user = await this.findOrFail(id);
    const ctx = await this.companiesService.findCompanyUserDetailContext(
      companyId,
      id,
    );

    return new UserAdminDetailDto({
      id: user.id,
      user_no: ctx.userNo,
      first_name: user.first_name,
      last_name: user.last_name,
      phone: user.phone,
      email: user.email,
      status: user.status,
      user_type: user.user_type,
      officer_title: user.officer_title,
      is_email_verified: user.is_email_verified,
      is_phone_verified: user.is_phone_verified,
      is_two_factor_enabled: user.is_two_factor_enabled,
      failed_login_attempts: user.failed_login_attempts,
      last_login_at: user.last_login_at,
      last_login_ip: user.last_login_ip,
      locked_until: user.locked_until,
      created_at: user.created_at,
      updated_at: user.updated_at,
      roles: ctx.roles,
      permissions: ctx.permissions,
      quotation_policy_data_scope: ctx.quotationPolicyDataScope,
      current_company: {
        id: ctx.companyId,
        name: ctx.companyName,
        slug: ctx.companySlug,
      },
    });
  }

  async updateLastLogin(
    id: string,
    lastLoginAt: Date,
    lastLoginIp: string | null,
  ): Promise<void> {
    await this.userRepository.update(id, {
      last_login_at: lastLoginAt,
      last_login_ip: lastLoginIp,
    });
  }

  async updatePassword(id: string, hashedPassword: string): Promise<void> {
    await this.userRepository.update(id, { password: hashedPassword });
  }

  async update(id: string, updateUserDto: UpdateUserDto): Promise<User> {
    const user = await this.findOrFail(id);
    const { roles, branch_id, ...safeUpdate } =
      updateUserDto as UpdateUserDto & {
        roles?: unknown;
        branch_id?: unknown;
      };
    void roles;
    void branch_id;
    Object.assign(user, safeUpdate);
    return this.userRepository.save(user);
  }

  async updateInCompany(
    companyId: string,
    id: string,
    dto: UpdateUserDto,
  ): Promise<UserProfileDto> {
    await this.companiesService.findCompanyUserContext(companyId, id);
    await this.update(id, dto);
    return this.findProfileInCompany(id, companyId);
  }

  /**
   * Grant or revoke the direct "select insurance channel" permission on a
   * user's company membership. Role-granted access (e.g. administrators) is
   * unaffected by a revoke.
   */
  async setInsuranceChannelAccessInCompany(
    companyId: string,
    id: string,
    granted: boolean,
    actor: AuthenticatedUser,
  ): Promise<UserAdminDetailDto> {
    const permission = await this.dataSource
      .getRepository(Permission)
      .findOne({ where: { name: SELECT_INSURANCE_CHANNEL_PERMISSION } });
    if (!permission) {
      throw new NotFoundException(
        'Insurance channel permission is not configured.',
      );
    }

    if (granted) {
      await this.companiesService.grantPermission(
        companyId,
        id,
        permission.id,
        { dataScope: QuotationPolicyDataScope.USER },
        actor,
      );
    } else {
      await this.companiesService.revokePermission(
        companyId,
        id,
        permission.id,
        actor,
      );
    }

    return this.findAdminDetailInCompany(id, companyId);
  }

  async updateDataScopeInCompany(
    companyId: string,
    id: string,
    dto: UpdateUserDataScopeDto,
    actor: AuthenticatedUser,
  ): Promise<UserAdminDetailDto> {
    await this.companiesService.updateQuotationPolicyDataScope(
      companyId,
      id,
      dto.quotation_policy_data_scope,
      actor,
      dto.reason,
    );

    return this.findAdminDetailInCompany(id, companyId);
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: { id: true, password: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const isMatch = await comparePasswords(oldPassword, user.password ?? '');
    if (!isMatch) throw new UnauthorizedException('Current password incorrect');

    const hashed = await hashPassword(newPassword);
    await this.userRepository.update(userId, { password: hashed });
    return { message: 'Password changed successfully' };
  }

  async updateVerificationToken(
    userId: string,
    token: string,
    expires: Date,
  ): Promise<void> {
    await this.userRepository.update(userId, {
      email_verification_token: token,
      email_verification_expires: expires,
    });
  }

  async markEmailVerified(userId: string): Promise<void> {
    await this.userRepository.update(userId, {
      is_email_verified: true,
      email_verification_token: null,
      email_verification_expires: null,
    });
  }

  async markPhoneVerified(userId: string): Promise<void> {
    await this.userRepository.update(userId, { is_phone_verified: true });
  }

  async findByVerificationToken(token: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: {
        email_verification_token: token,
        email_verification_expires: MoreThan(new Date()),
      },
    });
  }

  async update2FASecret(userId: string, secret: string): Promise<void> {
    await this.userRepository.update(userId, { two_factor_secret: secret });
  }

  async activate2FA(
    userId: string,
    secret: string,
    backupCodes: string[],
  ): Promise<void> {
    await this.userRepository.update(userId, {
      is_two_factor_enabled: true,
      two_factor_secret: secret,
      two_factor_backup_codes: backupCodes,
    });
  }

  async updateBackupCodes(
    userId: string,
    backupCodes: string[],
  ): Promise<void> {
    await this.userRepository.update(userId, {
      two_factor_backup_codes: backupCodes,
    });
  }

  async disable2FA(userId: string): Promise<void> {
    await this.userRepository.update(userId, {
      is_two_factor_enabled: false,
      two_factor_secret: null,
      two_factor_backup_codes: null,
    });
  }

  async assignRoleInCompany(
    companyId: string,
    userId: string,
    roleId: string,
    actor?: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    await this.companiesService.assignRole(companyId, userId, roleId, actor);
    return this.findProfileInCompany(userId, companyId);
  }

  async revokeRoleInCompany(
    companyId: string,
    userId: string,
    roleId: string,
    actor?: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    await this.companiesService.revokeRole(companyId, userId, roleId, actor);
    return this.findProfileInCompany(userId, companyId);
  }

  async removeFromCompany(
    companyId: string,
    userId: string,
    actor?: AuthenticatedUser,
  ): Promise<{ message: string }> {
    return this.companiesService.removeUserFromCompany(
      companyId,
      userId,
      actor,
    );
  }

  // ── Account lockout ─────────────────────────────────────────────────────────

  async lockAccount(userId: string, lockedUntil: Date): Promise<void> {
    await this.userRepository.update(userId, {
      locked_until: lockedUntil,
      status: 'locked',
    });
  }

  async incrementLoginAttempts(userId: string): Promise<void> {
    await this.userRepository.increment(
      { id: userId },
      'failed_login_attempts',
      1,
    );
  }

  async resetLoginAttempts(userId: string): Promise<void> {
    await this.userRepository.update(userId, {
      failed_login_attempts: 0,
      locked_until: null,
      status: 'active',
    });
  }

  async softDelete(id: string): Promise<void> {
    await this.userRepository.softDelete(id);
  }
}
