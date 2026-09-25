import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { startApp, type TestApp } from '../app';

describe('routes', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  it('all say who may call them', () => {
    const scanner = new MetadataScanner();
    const undeclared = t.app
      .get(DiscoveryService, { strict: false })
      .getControllers()
      .flatMap(({ metatype }) => {
        const prototype = (metatype as { prototype: Record<string, object> }).prototype;
        const onClass = Reflect.hasMetadata('crewledger:allow', metatype as object);
        return scanner
          .getAllMethodNames(prototype)
          .filter((name) => Reflect.hasMetadata('path', prototype[name]!))
          .filter((name) => !onClass && !Reflect.hasMetadata('crewledger:allow', prototype[name]!))
          .map((name) => `${(metatype as { name: string }).name}.${name}`);
      });
    expect(undeclared).toEqual([]);
  });
});
