// Baileys 7.3.0 decodifica StickerAction, mas não a publica como evento.
export function watchStickerActions(logger, onAction) {
  return new Proxy(logger, {
    get(target, property) {
      if (property === 'child') {
        return (...args) => watchStickerActions(target.child(...args), onAction)
      }
      if (property === 'trace') {
        return (...args) => {
          const [details, label] = args
          if (label === 'processing sync action' &&
            details?.syncAction?.syncAction?.value?.stickerAction) {
            try {
              onAction(details.syncAction.syncAction.value.stickerAction)
            } catch (error) {
              console.error('Falha ao processar figurinha favorita:', error)
            }
          }
          return target.trace(...args)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}
