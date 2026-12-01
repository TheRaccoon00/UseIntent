import React, { useState, useCallback, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, AppState } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useAppSettings } from '../hooks/useAppSettings';
import { getPlatformsLockStatus } from '../hooks/useSessionTimer';
import MessageNotificationChecker, {
  getSupportedMessageProvider,
  loadCachedMessageCounts,
} from '../components/MessageNotificationChecker';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Reanimated, { SharedValue, useAnimatedStyle, interpolate } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

function RightDeleteAction({
  drag,
  onDelete,
}: {
  drag: SharedValue<number>;
  onDelete: () => void;
}) {
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: interpolate(drag.value, [-100, 0], [0, 100]) }],
  }));

  return (
    <TouchableOpacity onPress={onDelete} style={styles.deleteAction}>
      <Reanimated.View style={[styles.deleteActionContent, animatedStyle]}>
        <Feather name="trash-2" size={24} color="#fff" />
        <Text style={styles.deleteActionText}>Delete</Text>
      </Reanimated.View>
    </TouchableOpacity>
  );
}

interface PlatformSettings {
  name: string;
  iconName: string;
  url: string;
  timeLimitMs: number;
  blockExplore: boolean;
  blockReels: boolean;
  showMessageBadge?: boolean;
  native: boolean;
  blueprintId?: string;
}

export default function HomeHub() {
  const router = useRouter();
  const { platforms, loading, removePlatform } = useAppSettings();
  const [lockedPlatforms, setLockedPlatforms] = useState<Record<string, boolean>>({});
  const [messageCounts, setMessageCounts] = useState<Record<string, number>>({});
  const [checkTrigger, setCheckTrigger] = useState(0);
  const [forceCheckId, setForceCheckId] = useState<string | null>(null);
  const lastOpenedPlatformRef = useRef<string | null>(null);

  useEffect(() => {
    loadCachedMessageCounts().then((cached) => {
      setMessageCounts(cached);
    });
  }, []);

  const refreshLockStatuses = useCallback(async () => {
    const statuses = await getPlatformsLockStatus(platforms);
    setLockedPlatforms(statuses);
  }, [platforms]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      getPlatformsLockStatus(platforms).then((statuses) => {
        if (active) setLockedPlatforms(statuses);
      });

      const returnedFromId = lastOpenedPlatformRef.current;
      lastOpenedPlatformRef.current = null;
      setForceCheckId(returnedFromId);
      setCheckTrigger((prev) => prev + 1);

      return () => {
        active = false;
      };
    }, [platforms])
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        refreshLockStatuses();
        setForceCheckId(null);
        setCheckTrigger((prev) => prev + 1);
      }
    });
    return () => subscription.remove();
  }, [refreshLockStatuses]);

  const handleCountUpdate = useCallback((id: string, count: number) => {
    setMessageCounts((prev) => ({
      ...prev,
      [id]: count,
    }));
  }, []);

  const handleSelectPlatform = (id: string) => {
    lastOpenedPlatformRef.current = id;
    router.push(`/browser/${id}`);
  };

  const handleOpenSettings = () => {
    router.push('/settings');
  };

  const handleAddPlatform = () => {
    router.push('/add-platform');
  };

  const handleDelete = async (id: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await removePlatform(id);
  };

  if (loading) return null;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>UseIntent Hub</Text>
          <Text style={styles.subtitleSmall}>Control your feeds. Own your time.</Text>
        </View>
        <View style={styles.headerButtons}>
          <TouchableOpacity onPress={handleAddPlatform} style={styles.headerButton}>
            <Feather name="plus" size={26} color="#1c1c1e" />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleOpenSettings} style={styles.headerButton}>
            <Feather name="settings" size={24} color="#1c1c1e" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Text style={styles.subtitle}>Choose your platform to browse mindfully.</Text>
        
        {(Object.entries(platforms) as [string, PlatformSettings][]).map(([id, platform]) => {
          const isLocked = Boolean(lockedPlatforms[id]);
          const supportsMessageBadge = Boolean(getSupportedMessageProvider(id, platform));
          const messageCount =
            supportsMessageBadge && platform.showMessageBadge !== false
              ? messageCounts[id] || 0
              : 0;
          return (
            <ReanimatedSwipeable
              key={id}
              renderRightActions={(_progress, drag) => (
                <RightDeleteAction drag={drag} onDelete={() => handleDelete(id)} />
              )}
              friction={2}
              rightThreshold={40}
            >
              <TouchableOpacity 
                style={[styles.platformCard, isLocked && styles.platformCardLocked]}
                onPress={() => handleSelectPlatform(id)}
                activeOpacity={0.7}
              >
                <View style={[styles.iconContainer, { backgroundColor: '#F2F2F7' }]}>
                  <Feather 
                    name={(platform.iconName || 'globe') as any} 
                    size={32} 
                    color={isLocked ? '#8E8E93' : '#1c1c1e'} 
                  />
                  {messageCount > 0 && (
                    <View
                      style={[
                        styles.messageBadge,
                        { borderColor: isLocked ? '#F9F9FB' : '#fff' },
                      ]}
                    >
                      <Text style={styles.messageBadgeText}>
                        {messageCount > 99 ? '99+' : String(messageCount)}
                      </Text>
                    </View>
                  )}
                </View>
                <View style={styles.platformInfo}>
                  <Text style={[styles.platformName, isLocked && styles.platformNameLocked]} numberOfLines={1}>
                    {platform.name}
                  </Text>
                  <Text style={styles.platformDesc} numberOfLines={1}>
                    {isLocked ? 'Daily limit reached' : 'Controlled browsing with highlights.'}
                  </Text>
                </View>
                {isLocked ? (
                  <View style={styles.lockedBadge}>
                    <Feather name="lock" size={12} color="#FF3B30" />
                    <Text style={styles.lockedBadgeText}>{"Time's Up"}</Text>
                  </View>
                ) : (
                  <Feather name="chevron-right" size={24} color="#C7C7CC" />
                )}
              </TouchableOpacity>
            </ReanimatedSwipeable>
          );
        })}

        <View style={styles.infoBox}>
          <Feather name="shield" size={20} color="#8E8E93" style={{ marginRight: 12 }} />
          <Text style={styles.infoText}>
            UseIntent gives you back your time by removing algorithmic triggers and addictive infinite feeds.
          </Text>
        </View>
      </ScrollView>

      <MessageNotificationChecker
        platforms={platforms}
        checkTrigger={checkTrigger}
        forceCheckId={forceCheckId}
        onCountUpdate={handleCountUpdate}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 20,
  },
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: '#1c1c1e',
    letterSpacing: -0.5,
  },
  subtitleSmall: {
    fontSize: 13,
    color: '#8E8E93',
    fontWeight: '500',
    marginTop: 2,
  },
  headerButton: {
    padding: 8,
  },
  scrollContent: {
    padding: 24,
  },
  subtitle: {
    fontSize: 16,
    color: '#8E8E93',
    marginBottom: 32,
    fontWeight: '500',
  },
  platformCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#F2F2F7',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  platformCardLocked: {
    backgroundColor: '#F9F9FB',
    borderColor: '#E9E9EB',
    shadowOpacity: 0.02,
  },
  iconContainer: {
    width: 60,
    height: 60,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
    position: 'relative',
  },
  messageBadge: {
    position: 'absolute',
    bottom: -4,
    right: -4,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 5,
    borderWidth: 2,
    borderColor: '#fff',
  },
  messageBadgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  platformInfo: {
    flex: 1,
    marginRight: 8,
  },
  platformName: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1c1c1e',
    marginBottom: 4,
  },
  platformNameLocked: {
    color: '#8E8E93',
  },
  platformDesc: {
    fontSize: 14,
    color: '#8E8E93',
  },
  lockedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FEECEB',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  lockedBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FF3B30',
  },
  deleteAction: {
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
    width: 100,
    height: 80, // Match card height approximately or use flex: 1 if container is defined
    borderRadius: 20,
    marginBottom: 16,
    marginLeft: 10,
  },
  deleteActionContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteActionText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 12,
    marginTop: 4,
  },
  infoBox: {
    flexDirection: 'row',
    backgroundColor: '#F9F9FB',
    borderRadius: 16,
    padding: 20,
    marginTop: 24,
    alignItems: 'flex-start',
  },
  infoText: {
    flex: 1,
    fontSize: 14,
    color: '#8E8E93',
    lineHeight: 20,
  },
});
