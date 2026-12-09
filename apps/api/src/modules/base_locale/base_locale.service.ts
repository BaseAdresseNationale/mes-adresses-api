import {
  HttpException,
  HttpStatus,
  Injectable,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  FindOptionsSelect,
  FindOptionsWhere,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { uniq, groupBy } from 'lodash';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue, QueueEvents } from 'bullmq';
import { PriorityEnum } from '@/shared/types/task.type';

import { Toponyme } from '@/shared/entities/toponyme.entity';
import { Voie } from '@/shared/entities/voie.entity';
import {
  BaseLocale,
  ImportTypeEnum,
  StatusBaseLocalEnum,
} from '@/shared/entities/base_locale.entity';
import { Habilitation } from '@/shared/modules/api_depot/api-depot.types';
import { BanPlateformService } from '@/shared/modules/ban_plateform/ban_plateform.service';

import { FromCsvType, extractFromCsv } from '@/lib/utils/csv.utils';
import { ToponymeService } from '@/modules/toponyme/toponyme.service';
import { VoieService } from '@/modules/voie/voie.service';
import { NumeroService } from '@/modules/numeros/numero.service';
import { CacheService } from '@/shared/modules/cache/cache.service';
import { CreateBaseLocaleDTO } from '@/modules/base_locale/dto/create_base_locale.dto';
import { ExtendedBaseLocaleDTO } from './dto/extended_base_locale.dto';
import { UpdateBaseLocaleDTO } from './dto/update_base_locale.dto';
import {
  FromCsvSourceType,
  PopulateService,
} from './sub_modules/populate/populate.service';
import { ImportFileBaseLocaleDTO } from './dto/import_file_base_locale.dto';
import { AllDeletedInBalDTO } from './dto/all_deleted_in_bal.dto';
import { createGeoJSONFeature } from '@/shared/utils/geojson.utils';
import { TaskTitle } from '@/shared/types/task.type';
import { QUEUE_NAME } from '@/shared/params/queue_name.const';
import { ExportCsvService } from '@/shared/modules/export_csv/export_csv.service';
import { BalTree, formatterBAL } from '@ban-team/formatter-bal';
import { Numero } from '@/shared/entities/numero.entity';

const KEY_POPULATE_BAL_ID = 'populateBalID';

@Injectable()
export class BaseLocaleService {
  constructor(
    @InjectQueue(QUEUE_NAME) private taskQueue: Queue,
    @InjectRepository(BaseLocale)
    private basesLocalesRepository: Repository<BaseLocale>,
    @Inject(forwardRef(() => VoieService))
    private voieService: VoieService,
    @Inject(forwardRef(() => ToponymeService))
    private toponymeService: ToponymeService,
    @Inject(forwardRef(() => NumeroService))
    private numeroService: NumeroService,
    @Inject(forwardRef(() => PopulateService))
    private populateService: PopulateService,
    @Inject(forwardRef(() => BanPlateformService))
    private banPlateformService: BanPlateformService,
    private exportCsvService: ExportCsvService,
    private cacheService: CacheService,
  ) {}

  public async findOneOrFail(balId: string): Promise<BaseLocale> {
    // Créer le filtre where et lance la requète postgres
    const where: FindOptionsWhere<BaseLocale> = { id: balId };
    const baseLocale = await this.basesLocalesRepository.findOne({
      where,
      withDeleted: true,
    });
    // Si la bal n'existe pas, on throw une erreur
    if (!baseLocale) {
      throw new HttpException(
        `BaseLocale ${balId} not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    return baseLocale;
  }

  public async count(where: FindOptionsWhere<BaseLocale>): Promise<number> {
    return this.basesLocalesRepository.count({ where });
  }

  public async findMany(
    where: FindOptionsWhere<BaseLocale>,
    select?: FindOptionsSelect<BaseLocale>,
  ): Promise<BaseLocale[]> {
    return this.basesLocalesRepository.find({
      where,
      ...(select && { select }),
    });
  }

  public async searchMany(
    where: FindOptionsWhere<BaseLocale>,
    limit?: number,
    offset?: number,
  ): Promise<BaseLocale[]> {
    const query = this.basesLocalesRepository
      .createQueryBuilder()
      .select()
      .where(where)
      .limit(limit)
      .offset(offset)
      .orderBy('created_at', 'ASC');

    return query.getMany();
  }

  public async countGroupByStatus(): Promise<any[]> {
    return this.basesLocalesRepository
      .createQueryBuilder()
      .select('status')
      .addSelect('COUNT(id)', 'count')
      .groupBy('status')
      .getRawMany();
  }

  public async createOne(
    createInput: CreateBaseLocaleDTO,
  ): Promise<BaseLocale> {
    // On récupère l'id ban de la BAL
    const banId: string = await this.banPlateformService.getIdBanCommune(
      createInput.commune,
    );
    // On créer l'object bal
    const entityToSave: BaseLocale = this.basesLocalesRepository.create({
      banId,
      nom: createInput.nom,
      commune: createInput.commune,
      status: StatusBaseLocalEnum.DRAFT,
      settings: {
        languageGoalIgnored: false,
        toponymeGoalIgnored: false,
        otherBalPublishedIgnored: createInput.otherBalPublishedIgnored,
      },
    });
    // On insert l'object dans postgres
    const newBaseLocale: BaseLocale =
      await this.basesLocalesRepository.save(entityToSave);
    // On retourne la Bal créé
    return newBaseLocale;
  }

  async extractAndPopulate(baseLocale: BaseLocale): Promise<BaseLocale> {
    const key = `${KEY_POPULATE_BAL_ID}#${baseLocale.id}`;
    await this.cacheService.set(key, '');
    // On extrait la Bal de l'assemblage BAN ou la derniere revision sur l'api-depot
    const data: FromCsvSourceType = await this.populateService.extract(
      baseLocale.commune,
    );
    // On met le type d'import a jour
    if (data.importType) {
      await this.basesLocalesRepository.update(
        { id: baseLocale.id },
        { importType: data.importType },
      );
    }
    // On populate la Bal
    const res = await this.populate(baseLocale, data);
    await this.cacheService.del(key);
    return res;
  }

  async isPopulating(baseLocale: BaseLocale): Promise<boolean> {
    const key = `${KEY_POPULATE_BAL_ID}#${baseLocale.id}`;
    const value = await this.cacheService.get(key);
    return value !== null;
  }

  async importFile(
    baseLocale: BaseLocale,
    file: Buffer,
  ): Promise<ImportFileBaseLocaleDTO> {
    // On extrait les infos du fichier
    const {
      voies,
      numeros,
      toponymes,
      communeNomsAlt,
      isValid,
      accepted,
      rejected,
    }: FromCsvType = await extractFromCsv(file, baseLocale.commune);
    // Si les informations ne sont pas valide on lance une erreur
    if (!isValid) {
      throw new HttpException(
        `CSV file is not valid`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    // On populate la Bal avec les infos du fichier
    await this.populate(baseLocale, {
      voies,
      numeros,
      toponymes,
      communeNomsAlt,
    });
    // On met le type d'import a jour
    await this.basesLocalesRepository.update(
      { id: baseLocale.id },
      { importType: ImportTypeEnum.CSV },
    );
    // On met a jour le updatedAt de la Bal
    await this.touch(baseLocale.id);

    return {
      isValid: true,
      accepted,
      rejected,
      commune: baseLocale.commune,
      voies: voies.length,
      numeros: numeros.length,
    };
  }

  async updateOne(
    baseLocale: BaseLocale,
    update: UpdateBaseLocaleDTO,
  ): Promise<BaseLocale> {
    await this.basesLocalesRepository
      .createQueryBuilder('bases_locales')
      .update(BaseLocale)
      .set({
        ...update,
        updatedAt: () => `updatedAt`,
      })
      .where(`bases_locales.id = :id`, {
        id: baseLocale.id,
      })
      .execute();

    // On retourne la Bal mis a jour
    return this.basesLocalesRepository.findOneBy({ id: baseLocale.id });
  }

  async deleteOne(baseLocale: BaseLocale) {
    // On archive la Bal
    await this.basesLocalesRepository.softDelete({ id: baseLocale.id });
  }

  async findAllDeletedByBal(
    baseLocale: BaseLocale,
  ): Promise<AllDeletedInBalDTO> {
    // On récupère les numeros archivés
    const numerosDeleted = await this.numeroService.findManyWithDeleted({
      balId: baseLocale.id,
      deletedAt: Not(IsNull()),
    });
    const numerosByVoieId = groupBy(numerosDeleted, 'voieId');
    // On récupère les voies archivés ou celle qui ont des numéros archivés
    const voies: any[] = await this.voieService.findManyWithDeleted([
      {
        id: In(Object.keys(numerosByVoieId)),
      },
      {
        balId: baseLocale.id,
        deletedAt: Not(IsNull()),
      },
    ]);
    // On populate les voie avec les numeros
    const voiesPopulate: Voie[] = voies.map((voie: Voie) => ({
      ...voie,
      numeros: numerosByVoieId[voie.id] || [],
    }));
    // On récupère les toponyme archivé de la bal
    const toponymes: Toponyme[] =
      await this.toponymeService.findManyWithDeleted({
        balId: baseLocale.id,
        deletedAt: Not(IsNull()),
      });
    // On retourne le voies et toponyme archivé
    return {
      voies: voiesPopulate,
      toponymes,
    };
  }

  async populate(
    baseLocale: BaseLocale,
    { voies, toponymes, numeros, communeNomsAlt }: FromCsvType,
    deleteExisting: boolean = true,
  ): Promise<BaseLocale> {
    if (communeNomsAlt) {
      await this.basesLocalesRepository.update(baseLocale.id, {
        communeNomsAlt,
      });
      baseLocale.communeNomsAlt = communeNomsAlt;
    }
    if (deleteExisting) {
      // On supprime les numeros, vois et toponymes si il y en a
      await this.numeroService.deleteMany({ balId: baseLocale.id });
      await this.voieService.deleteMany({ balId: baseLocale.id });
      await this.toponymeService.deleteMany({ balId: baseLocale.id });
    }
    // On import les voies, toponymes et numeros du fichier
    await this.voieService.importMany(baseLocale, voies);
    await this.toponymeService.importMany(baseLocale, toponymes);
    await this.numeroService.importMany(baseLocale, numeros);
    // On calcule les centroid des voies
    const voiesCreated: Voie[] = await this.voieService.findMany({
      balId: baseLocale.id,
    });
    await Promise.all(
      voiesCreated.map(({ id }) => this.voieService.calcCentroidAndBbox(id)),
    );
    // On met a jour le updatedAt de la Bal (sert de version aux tuiles)
    await this.touch(baseLocale.id);
    // On retourne la Bal
    return baseLocale;
  }

  async extendWithNumeros(
    baseLocale: BaseLocale,
  ): Promise<ExtendedBaseLocaleDTO> {
    const { nbNumeros, nbNumerosCertifies } =
      await this.numeroService.countBalNumeroAndCertifie(baseLocale.id);
    const balExtended: ExtendedBaseLocaleDTO = {
      ...baseLocale,
      nbNumeros: Number(nbNumeros),
      nbNumerosCertifies: Number(nbNumerosCertifies),
      isAllCertified:
        Number(nbNumeros) > 0
          ? Number(nbNumeros) === Number(nbNumerosCertifies)
          : false,
    };
    return balExtended;
  }

  async getParcelles(basesLocale: BaseLocale): Promise<string[]> {
    // On récupère les parcelle des toponyme de la Bal
    const toponymesWithParcelles =
      await this.toponymeService.findDistinctParcelles(basesLocale.id);
    // On récupère les parcelles des numeros de la Bal
    const numerosWithParcelles = await this.numeroService.findDistinctParcelles(
      basesLocale.id,
    );
    // On concat et unifie les parcelles et on les retourne
    const parcelles = uniq([
      ...numerosWithParcelles,
      ...toponymesWithParcelles,
    ]);
    return parcelles;
  }

  async updateHabilitation(
    baseLocale: BaseLocale,
    habilitation: Habilitation,
  ): Promise<void> {
    await this.basesLocalesRepository.update(
      { id: baseLocale.id },
      { habilitationId: habilitation.id },
    );
  }

  async getGeoJSONFilairesDeVoie(
    baseLocale: BaseLocale,
  ): Promise<GeoJSON.FeatureCollection> {
    const rawFilaires = await this.voieService.findVoiesTraces(baseLocale.id);

    const filaireGeoJSON: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: rawFilaires.map((raw) =>
        createGeoJSONFeature(
          {
            type: 'LineString',
            coordinates: JSON.parse(raw.trace).coordinates,
          },
          {
            nom: raw.nom,
            commune: baseLocale.commune,
            updatedAt: raw.updatedat,
            createdAt: raw.createdat,
          },
        ),
      ),
    };

    return filaireGeoJSON;
  }

  async forcePublish(
    balId: string,
    priority: PriorityEnum = PriorityEnum.HIGH,
  ) {
    const queueEvents = new QueueEvents(QUEUE_NAME, {
      connection: this.taskQueue.opts.connection,
    });
    await queueEvents.waitUntilReady();

    const job: Job = await this.taskQueue.add(
      TaskTitle.FORCE_PUBLISH,
      { balId },
      { priority },
    );

    try {
      return await job.waitUntilFinished(queueEvents, 30000);
    } catch (error) {
      this.taskQueue.remove(job.id);
      throw error;
    } finally {
      await queueEvents.close();
    }
  }

  async syncIdsBAN(baseLocale: BaseLocale) {
    const csvFile: string = await this.exportCsvService.exportToCsv(baseLocale);
    const { tree: treeBAL } = (await formatterBAL(
      Buffer.from(csvFile, 'utf8'),
      {
        withTree: true,
      },
    )) as { tree: BalTree; file: Buffer };

    for (const voies of Object.values(treeBAL.voies)) {
      if (voies.previous_id_ban_toponyme !== voies.id_ban_toponyme) {
        await this.basesLocalesRepository
          .createQueryBuilder('voies')
          .update(Voie)
          .set({
            banId: voies.id_ban_toponyme,
          })
          .where({
            banId: voies.previous_id_ban_toponyme,
            balId: baseLocale.id,
          })
          .execute();
      }
      for (const numero of Object.values(voies.numeros)) {
        if (numero.previous_id_ban_adresse !== numero.id_ban_adresse) {
          await this.basesLocalesRepository
            .createQueryBuilder('numeros')
            .update(Numero)
            .set({
              banId: numero.id_ban_adresse,
            })
            .where({
              banId: numero.previous_id_ban_adresse,
              balId: baseLocale.id,
            })
            .execute();
        }
      }
    }
  }

  // updatedAt sert de version aux tuiles (ETag) et à la détection des BAL à republier :
  // il doit être strictement croissant à la milliseconde près, même si deux écritures
  // tombent dans la même ms ou si l'horloge d'un conteneur est en retard.
  // Postgres sérialise les UPDATE concurrents sur une même ligne et réévalue le GREATEST
  // sur la dernière version, donc chaque touch donne une valeur distincte.
  touch(balId: string, updatedAt: Date = new Date()) {
    return this.basesLocalesRepository
      .createQueryBuilder()
      .update(BaseLocale)
      .set({
        updatedAt: () =>
          `GREATEST(:updatedAt::timestamp, date_trunc('milliseconds', updated_at) + interval '1 millisecond')`,
      })
      .setParameters({ updatedAt })
      .where('id = :balId', { balId })
      .execute();
  }
}
