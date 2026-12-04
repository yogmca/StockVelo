import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, FlatList, ActivityIndicator } from 'react-native';
import { useNavigation } from '@react-navigation/native';

export default function HistoryScreen({ navigation }) {
  const navigation = useNavigation();

  const trades = [
    { id: '1', symbol: 'AAPL', type: 'buy', quantity: 10, price: 185.42, total: 1854.20, date: '2024-01-15' },
    { id: '2', symbol: 'TSLA', type: 'sell', quantity: 5, price: 245.80, total: 1229.00, date: '2024-01-14' },
    { id: '3', symbol: 'GOOGL', type: 'buy', quantity: 20, price: 142.30, total: 2846.00, date: '2024-01-13' },
    { id: '4', symbol: 'MSFT', type: 'sell', quantity: 15, price: 415.60, total: 6234.00, date: '2024-01-12' },
  ];

  return (
    <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <Text style={styles.headerText}>Trade History</Text>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.backBtnText}>Back</Text>
        </TouchableOpacity>
      </View>

      {trades.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No trades yet</Text>
          <Text style={styles.emptySubText}>Start your first trade</Text>
        </View>
      ) : (
        <FlatList
          data={trades}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={styles.tradeItem}>
              <View style={styles.tradeInfo}>
                <Text style={styles.symbol}>{item.symbol}</Text>
                <View style={styles.details}>
                  <Text style={styles.type}>{item.type.toUpperCase()}</Text>
                  <Text style={styles.detailsText}>×{item.quantity} @ ${item.price}</Text>
                </View>
              </View>
              <View style={styles.total}>
                <Text style={styles.totalText}>${item.total.toFixed(2)}</Text>
              </View>
              <Text style={styles.date}> {item.date} </Text>
            </View>
          )}
        />
      )

      <ActivityIndicator size='small' color='#1a1a2e' />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, bg: '#fafafa', px: 20 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', mb: 30 },
  headerText: { color: '#1a1a2e', fs: 28, fw: 'bold' },
  backBtn: { bg: '#00d4aa', px: 12, py: 6, br: 20, al: 'center' },
  backBtnText: { color: '#1a1a2e', fs: 14, fw: '600' },
  emptyState: { flex: 1, jc: 'center', ac: 'center', px: 40 },
  emptyText: { color: '#666', fs: 16, mb: 8 },
  emptySubText: { color: '#999', fs: 14 },
  tradeItem: { bg: '#fff', br: 12, px: 15, py: 12, mb: 12, sd: 0, sc: '#000', so: { w: 0, h: 2 }, sp: 0.05, sr: 4, e: 1, fd: 'row', ai: 'center', jc: 'space-between' },
  tradeInfo: {},
  symbol: { color: '#1a1a2e', fs: 14, fw: '600' },
  details: {},
  type: { color: '#00d4aa', fs: 12, fw: '600' },
  detailsText: { color: '#666', fs: 11, ml: 4 },
  total: { flexDirection: 'row', al: 'flex-end' },
  totalText: { color: '#1a1a2e', fs: 14, fw: 'bold' },
  date: { color: '#999', fs: 11, mt: 4 },
});