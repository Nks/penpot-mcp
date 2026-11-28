/**
 * test/integration/prototype.test.ts
 *
 * Prototype support against a real Penpot: links written on shapes come back as Penpot's own
 * interaction data, flows are stored on the page, and the bundle Penpot's viewer loads carries
 * both. Skips itself when Penpot credentials aren't configured.
 */
import { describe, it, expect } from 'vitest'
import { contentTools } from '../../src/tools/content.js'
import { prototypeTools } from '../../src/tools/prototype.js'
import { hasPenpotCredentials, withScratchProject, callTool, TEST_TOKENS_PATH } from './helpers/scratch-project.js'

const d = hasPenpotCredentials() ? describe : describe.skip

d('prototypes', () => {
  it('wires links and flows that Penpot stores as its own, reads them back, and keeps them sound through clone and delete', async () => {
    await withScratchProject('prototype', async ({ client, fileId, pageId }) => {
      const tools = [...contentTools(TEST_TOKENS_PATH), ...prototypeTools('https://penpot.test')]
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const call = (name: string, input: Record<string, unknown> = {}): Promise<any> =>
        callTool(tools.find((t) => t.name === name)!, client, { fileId, pageId, ...input })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const readPage = async (): Promise<any> => (await client.getFile(fileId)).data.pagesIndex[pageId]!

      const [home, detail, menu] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
      const made = await call('penpot_add_shapes', {
        shapes: [
          // The link is listed before the board it leads to: order within one call does not matter.
          { type: 'frame', id: home, name: 'Home', x: 0, y: 0, width: 300, height: 200 },
          {
            type: 'rect', name: 'Button', x: 10, y: 10, width: 80, height: 30, parentId: home, fillColor: '#101828',
            interactions: [{ destinationId: detail, animation: { animationType: 'slide', direction: 'left' } }],
          },
          { type: 'rect', name: 'Hover', x: 10, y: 60, width: 80, height: 30, parentId: home, fillColor: '#D38400' },
          { type: 'frame', name: 'Card', x: 150, y: 10, width: 100, height: 100, parentId: home },
          { type: 'frame', id: detail, name: 'Detail', x: 400, y: 0, width: 300, height: 200 },
          { type: 'text', name: 'Back', x: 410, y: 10, width: 60, height: 20, parentId: detail, characters: 'Back', interactions: [{ actionType: 'prev-screen' }] },
          { type: 'frame', id: menu, name: 'Menu', x: 800, y: 0, width: 120, height: 80 },
        ],
      })
      const [, button, hover, card, , back] = made.shapeIds as string[]

      // Hover as a mouse-enter / mouse-leave pair, a timed advance on a board, and a link out.
      await call('penpot_update_shapes', {
        patches: [
          {
            shapeId: hover,
            interactions: [
              { eventType: 'mouse-enter', actionType: 'open-overlay', destinationId: menu, overlayPosition: { x: 100, y: 60 }, backgroundOverlay: true },
              { eventType: 'mouse-leave', actionType: 'close-overlay', destinationId: menu },
            ],
          },
          { shapeId: detail, interactions: [{ eventType: 'after-delay', delay: 1500, destinationId: home, animation: { animationType: 'dissolve' } }] },
          { shapeId: menu, interactions: [{ actionType: 'open-url', url: 'https://example.com/help' }] },
        ],
      })

      let page = await readPage()
      // What Penpot stored, under its own names.
      expect(page.objects[button!].interactions).toEqual([
        {
          eventType: 'click', actionType: 'navigate', destination: detail, preserveScroll: false,
          animation: { animationType: 'slide', duration: 300, easing: 'linear', direction: 'left', way: 'in', offsetEffect: false },
        },
      ])
      expect(page.objects[hover!].interactions).toEqual([
        { eventType: 'mouse-enter', actionType: 'open-overlay', destination: menu, overlayPosType: 'manual', overlayPosition: { x: 100, y: 60 }, backgroundOverlay: true },
        { eventType: 'mouse-leave', actionType: 'close-overlay', destination: menu },
      ])
      expect(page.objects[detail].interactions).toEqual([
        { eventType: 'after-delay', actionType: 'navigate', destination: home, delay: 1500, preserveScroll: false, animation: { animationType: 'dissolve', duration: 300, easing: 'linear' } },
      ])
      expect(page.objects[menu].interactions).toEqual([{ eventType: 'click', actionType: 'open-url', url: 'https://example.com/help' }])
      expect(page.objects[back!].interactions).toEqual([{ eventType: 'click', actionType: 'prev-screen' }])
      // Writing links left the shapes as they were: the board keeps its children, the text its words.
      expect(page.objects[detail].shapes).toEqual([back])
      expect(page.objects[back!].content.children[0].children[0].children[0].text).toBe('Back')
      // A board inside a board is not one of the viewer's screens.
      expect(page.objects[card!].hideInViewer).toBe(true)
      expect(page.objects[home].hideInViewer).toBeUndefined()

      // Two flows, each with its starting board.
      const light = await call('penpot_set_flow', { name: 'Light', startingFrameId: home })
      const dark = await call('penpot_set_flow', { name: 'Dark', startingFrameId: detail })
      expect(light.created && dark.created).toBe(true)
      // Naming the board again renames its flow rather than adding one.
      expect(await call('penpot_set_flow', { name: 'Dark mode', startingFrameId: detail })).toMatchObject({ flowId: dark.flowId, created: false })
      await expect(call('penpot_set_flow', { name: 'Nested', startingFrameId: card })).rejects.toThrow(/not a board at the top level/)

      const listed = await call('penpot_list_flows')
      expect(listed.flows).toHaveLength(2)
      expect(listed.flows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ flowId: light.flowId, name: 'Light', startingFrameId: home, startingFrameName: 'Home' }),
          expect.objectContaining({ flowId: dark.flowId, name: 'Dark mode', startingFrameId: detail, startingFrameName: 'Detail' }),
        ]),
      )
      expect(listed.linkedShapeCount).toBe(5)
      expect(listed).not.toHaveProperty('nestedBoardsShownAsScreens')
      // A nested board that is not hidden from the viewer is pointed out, and can be hidden again.
      await call('penpot_update_shapes', { patches: [{ shapeId: card, hideInViewer: false }] })
      expect((await readPage()).objects[card!].hideInViewer).toBeUndefined()
      expect((await call('penpot_list_flows')).nestedBoardsShownAsScreens).toEqual([{ id: card, name: 'Card' }])
      await call('penpot_update_shapes', { patches: [{ shapeId: card, hideInViewer: true }] })
      expect((await readPage()).objects[card!].hideInViewer).toBe(true)
      page = await readPage()
      expect(page.flows[dark.flowId]).toEqual({ id: dark.flowId, name: 'Dark mode', startingFrame: detail })

      // Read back through the tools, in the form they take.
      const wiring = await call('penpot_find_shapes', { hasInteractions: true })
      expect(wiring.count).toBe(5)
      expect(wiring.shapes.find((s: { id: string }) => s.id === button)).toMatchObject({
        boardId: home,
        interactions: [expect.objectContaining({ eventType: 'click', actionType: 'navigate', destinationId: detail, destinationName: 'Detail' })],
      })
      const hoverShape = await call('penpot_get_shape', { shapeId: hover })
      expect(hoverShape.interactions.map((i: { eventType: string }) => i.eventType)).toEqual(['mouse-enter', 'mouse-leave'])
      // …and written back as read, plus one more: the way to add a link to a shape that has some.
      await call('penpot_update_shapes', {
        patches: [{ shapeId: hover, interactions: [...hoverShape.interactions, { eventType: 'click', actionType: 'toggle-overlay', destinationId: menu }] }],
      })
      page = await readPage()
      expect(page.objects[hover!].interactions).toHaveLength(3)
      expect(page.objects[hover!].interactions[0]).toMatchObject({ overlayPosType: 'manual', overlayPosition: { x: 100, y: 60 }, backgroundOverlay: true })

      // The bundle Penpot's viewer loads carries the flows and the links.
      const bundle = JSON.stringify(
        await (client as unknown as { call: (method: string, http: string, params: object) => Promise<unknown> }).call('get-view-only-bundle', 'POST', { fileId }),
      )
      expect(bundle).toContain(light.flowId)
      expect(bundle).toContain('"startingFrame":"' + home + '"')
      expect(bundle).toContain('"actionType":"navigate","destination":"' + detail + '"')
      expect(bundle).toContain('"eventType":"mouse-enter"')

      // Cloned together, linked boards give a linked copy.
      const copies = await call('penpot_clone_shapes', { shapeIds: [home, detail], dy: 400 })
      const [homeCopy, detailCopy] = copies.clonedRootIds as [string, string]
      page = await readPage()
      // Menu was not cloned: the hover copy's three links still lead to it, and the result says so.
      const hoverCopy = page.objects[homeCopy].shapes.map((id: string) => page.objects[id]).find((s: { name: string }) => s.name === 'Hover')
      expect(copies.externalLinks).toEqual(Array(3).fill({ shapeId: hoverCopy.id, destinationId: menu }))
      expect(hoverCopy.interactions.map((i: { destination: string }) => i.destination)).toEqual([menu, menu, menu])
      const buttonCopy = page.objects[homeCopy].shapes.map((id: string) => page.objects[id]).find((s: { name: string }) => s.name === 'Button')
      expect(buttonCopy.interactions[0].destination).toBe(detailCopy)
      expect(page.objects[detailCopy].interactions[0].destination).toBe(homeCopy)

      // Deleting a board takes its flow and the links to it along.
      const deleted = await call('penpot_delete_shapes', { shapeIds: [detail] })
      expect(deleted.deletedFlowIds).toEqual([dark.flowId])
      expect(deleted.unlinkedShapeIds).toEqual([button])
      page = await readPage()
      expect(Object.keys(page.flows)).toEqual([light.flowId])
      expect(page.objects[button!].interactions).toBeUndefined()
      expect(page.objects[home].shapes).toHaveLength(3)

      await call('penpot_update_shapes', { patches: [{ shapeId: menu, clearInteractions: true }] })
      await call('penpot_delete_flow', { flowId: light.flowId })
      page = await readPage()
      expect(page.objects[menu].interactions).toBeUndefined()
      expect(page.flows).toBeUndefined()
    })
  })
})
